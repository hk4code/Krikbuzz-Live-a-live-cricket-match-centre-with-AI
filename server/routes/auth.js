import express from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { signToken } from '../middleware/auth.js';
import { createSlidingWindowLimiter } from '../middleware/rateLimit.js';

const BCRYPT_ROUNDS = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createAuthRouter({ loginLimitMax = 20, loginLimitWindowMs = 60_000 } = {}) {
  const router = express.Router();

  const loginLimiter = createSlidingWindowLimiter({
    windowMs: loginLimitWindowMs,
    max: loginLimitMax,
    keyFn: (req) => req.ip || 'unknown',
    message: 'Too many login attempts, please try again later',
  });

  router.post('/signup', async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

      if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ error: 'Valid email is required' });
      }
      if (password.length < 6 || password.length > 128) {
        return res.status(400).json({ error: 'Password must be 6 to 128 characters' });
      }
      if (!name || name.length > 80) {
        return res.status(400).json({ error: 'Name is required (max 80 characters)' });
      }

      const existing = await User.findOne({ email }).lean();
      if (existing) {
        return res.status(409).json({ error: 'Email already registered' });
      }

      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      // Always force role to 'fan' regardless of what the client sends in req.body
      const user = await User.create({ email, name, passwordHash, role: 'fan' });
      const token = signToken(user);
      return res.status(201).json({ token, user: user.toPublicJSON() });
    } catch (err) {
      if (err?.code === 11000) {
        return res.status(409).json({ error: 'Email already registered' });
      }
      return next(err);
    }
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!EMAIL_RE.test(email) || !password) {
        return res.status(400).json({ error: 'Email and password are required' });
      }

      const user = await User.findOne({ email });
      if (!user) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const ok = await bcrypt.compare(password, user.passwordHash);
      if (!ok) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const token = signToken(user);
      return res.json({ token, user: user.toPublicJSON() });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
