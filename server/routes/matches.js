import express from 'express';
import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { InningsSummary } from '../models/InningsSummary.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { generateNextBall } from '../services/simulator.js';

export function serializeBall(doc) {
  return {
    type: 'ball',
    matchId: doc.matchId,
    seq: doc.seq,
    cycle: doc.cycle,
    innings: doc.innings,
    over: doc.over,
    ballInOver: doc.ballInOver,
    isLegal: doc.isLegal,
    runsOffBat: doc.runsOffBat,
    extraRuns: doc.extraRuns,
    extraType: doc.extraType,
    totalRuns: doc.totalRuns,
    isWicket: doc.isWicket,
    batter: doc.batter,
    bowler: doc.bowler,
    scoreAfter: doc.scoreAfter,
    wicketsAfter: doc.wicketsAfter,
    oversAfter: doc.oversAfter,
    runRateAfter: doc.runRateAfter,
    commentary: doc.commentary,
    commentarySource: doc.commentarySource,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
  };
}

function validateDelivery(raw) {
  if (raw === undefined) return { valid: true, value: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'delivery must be an object' };
  }
  const runsOffBat = raw.runsOffBat ?? 0;
  const extraRuns = raw.extraRuns ?? 0;
  const extraType = raw.extraType ?? null;
  const isWicket = raw.isWicket ?? false;

  if (!Number.isInteger(runsOffBat) || runsOffBat < 0 || runsOffBat > 6) {
    return { valid: false, error: 'delivery.runsOffBat must be an integer 0..6' };
  }
  if (!Number.isInteger(extraRuns) || extraRuns < 0 || extraRuns > 6) {
    return { valid: false, error: 'delivery.extraRuns must be an integer 0..6' };
  }
  if (extraType !== null && extraType !== 'wide' && extraType !== 'no-ball') {
    return { valid: false, error: 'delivery.extraType must be wide, no-ball, or null' };
  }
  if (typeof isWicket !== 'boolean') {
    return { valid: false, error: 'delivery.isWicket must be a boolean' };
  }
  return { valid: true, value: { runsOffBat, extraRuns, extraType, isWicket } };
}

export function createMatchesRouter({ onBall = null, ballQueue = null } = {}) {
  const router = express.Router();

  router.get('/', async (_req, res, next) => {
    try {
      const matches = await Match.find({}).sort({ createdAt: 1 }).lean();
      return res.json({
        matches: matches.map((m) => ({
          id: m.matchId,
          matchId: m.matchId,
          title: m.title,
          format: m.format,
          status: m.status,
          cycle: m.cycle,
          lastSeq: m.lastSeq,
          teams: m.teams,
          state: m.state,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/:id/balls', async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const sinceRaw = req.query.since;
      const since = sinceRaw === undefined ? 0 : Number(sinceRaw);

      if (!Number.isFinite(since) || since < 0 || !Number.isInteger(since)) {
        return res.status(400).json({ error: 'since must be a non-negative integer' });
      }

      const docs = await Ball.find({ matchId, seq: { $gt: since } })
        .sort({ seq: 1 })
        .lean();

      return res.json({ balls: docs.map(serializeBall) });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/:id/summaries', async (req, res, next) => {
    try {
      const summaries = await InningsSummary.find({ matchId: req.params.id })
        .sort({ createdAt: -1 })
        .limit(6)
        .lean();
      return res.json({ summaries });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const rawCount = req.body?.count;
      const count = rawCount === undefined ? 1 : Number(rawCount);

      if (!Number.isInteger(count) || count < 1 || count > 20) {
        return res.status(400).json({ error: 'count must be an integer between 1 and 20' });
      }

      const checked = validateDelivery(req.body?.delivery);
      if (!checked.valid) {
        return res.status(400).json({ error: checked.error });
      }
      const delivery = checked.value;

      const generated = [];
      let lastMatch = null;
      for (let i = 0; i < count; i += 1) {
        const result = await generateNextBall(matchId, { delivery, onBall, ballQueue });
        generated.push(result.ball);
        lastMatch = result.match;
      }

      return res.json({
        balls: generated,
        lastSeq: lastMatch?.lastSeq ?? 0,
        cycle: lastMatch?.cycle ?? 1,
        state: lastMatch?.state ?? null,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
