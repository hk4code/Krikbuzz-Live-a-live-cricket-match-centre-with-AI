import express from 'express';
import { Match } from '../models/Match.js';
import { Prediction } from '../models/Prediction.js';
import { requireAuth } from '../middleware/auth.js';
import { VALID_BUCKETS, isOverOpenForPrediction } from '../services/predictionScoring.js';
import { getLeaderboard } from '../services/predictions.js';

export function createPredictionsRouter() {
  const router = express.Router({ mergeParams: true });

  router.post('/:id/predictions', requireAuth, async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const innings = Number(req.body?.innings);
      const over = Number(req.body?.over);
      const bucket = req.body?.bucket;

      if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
        return res.status(400).json({ error: 'innings must be 1 or 2' });
      }
      if (!Number.isInteger(over) || over < 1 || over > 20) {
        return res.status(400).json({ error: 'over must be an integer between 1 and 20' });
      }
      if (!VALID_BUCKETS.includes(bucket)) {
        return res.status(400).json({ error: 'bucket must be 0-5, 6-10, or 11+' });
      }

      const match = await Match.findOne({ matchId }).lean();
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }

      if (!isOverOpenForPrediction(match.state, innings, over)) {
        return res.status(409).json({ error: 'Prediction locked: over has already started' });
      }

      const prediction = await Prediction.create({
        userId: req.user.id,
        userName: req.user.name,
        matchId,
        cycle: match.cycle,
        innings,
        over,
        bucket,
      });

      return res.status(201).json({
        prediction: {
          id: String(prediction._id),
          matchId: prediction.matchId,
          cycle: prediction.cycle,
          innings: prediction.innings,
          over: prediction.over,
          bucket: prediction.bucket,
          status: prediction.status,
          points: prediction.points,
        },
      });
    } catch (err) {
      if (err?.code === 11000) {
        return res.status(409).json({ error: 'You already predicted this over' });
      }
      return next(err);
    }
  });

  router.get('/:id/predictions/me', requireAuth, async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const items = await Prediction.find({ matchId, userId: req.user.id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
      return res.json({ predictions: items });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/:id/leaderboard', async (req, res, next) => {
    try {
      const leaderboard = await getLeaderboard(req.params.id);
      return res.json({ leaderboard });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
