import express from 'express';
import { ChatMessage } from '../models/ChatMessage.js';
import { requireAuth } from '../middleware/auth.js';
import { createSlidingWindowLimiter } from '../middleware/rateLimit.js';
import { escapeHtml, moderateText } from '../services/moderation.js';

export function createChatRouter({
  broadcast = null,
  llmModerate = null,
  rateLimitMax = 5,
  rateLimitWindowMs = 10_000,
} = {}) {
  const router = express.Router({ mergeParams: true });

  const chatLimiter = createSlidingWindowLimiter({
    windowMs: rateLimitWindowMs,
    max: rateLimitMax,
    keyFn: (req) => `chat:${req.user?.id || req.ip}`,
    message: 'Too many chat messages. Limit is 5 messages per 10 seconds.',
  });

  router.get('/:id/chat', async (req, res, next) => {
    try {
      const docs = await ChatMessage.find({ matchId: req.params.id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();

      const messages = docs.reverse().map((m) => ({
        type: 'chat',
        id: String(m._id),
        matchId: m.matchId,
        userId: String(m.userId),
        userName: m.userName,
        text: m.text,
        createdAt: m.createdAt instanceof Date ? m.createdAt.toISOString() : m.createdAt,
      }));

      return res.json({ messages });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/:id/chat', requireAuth, chatLimiter, async (req, res, next) => {
    try {
      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!rawText) {
        return res.status(400).json({ error: 'Chat message text is required' });
      }
      if (rawText.length > 300) {
        return res.status(400).json({ error: 'Chat message must be 300 characters or less' });
      }

      const mod = await moderateText(rawText, { llmModerate });
      if (mod.flagged) {
        return res.status(422).json({ error: 'Message blocked by moderation' });
      }

      const safeText = escapeHtml(rawText);
      const safeUserName = escapeHtml(req.user.name);

      const saved = await ChatMessage.create({
        matchId: req.params.id,
        userId: req.user.id,
        userName: safeUserName,
        text: safeText,
      });

      const payload = {
        type: 'chat',
        id: String(saved._id),
        matchId: saved.matchId,
        userId: String(saved.userId),
        userName: saved.userName,
        text: saved.text,
        createdAt: saved.createdAt.toISOString(),
      };

      if (typeof broadcast === 'function') {
        broadcast(saved.matchId, payload);
      }

      return res.status(201).json({ message: payload });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
