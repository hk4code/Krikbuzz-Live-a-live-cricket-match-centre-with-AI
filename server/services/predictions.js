import { Prediction } from '../models/Prediction.js';
import { scorePrediction } from './predictionScoring.js';

export async function scoreCompletedOver({ matchId, cycle, innings, over, overRuns }) {
  const pending = await Prediction.find({
    matchId,
    cycle,
    innings,
    over,
    status: 'pending',
  });

  if (pending.length === 0) return 0;

  const ops = pending.map((doc) => ({
    updateOne: {
      filter: { _id: doc._id, status: 'pending' },
      update: {
        $set: {
          status: 'scored',
          actualRuns: overRuns,
          points: scorePrediction(doc.bucket, overRuns),
        },
      },
    },
  }));

  await Prediction.bulkWrite(ops);
  return pending.length;
}

export async function voidUnplayedOvers({ matchId, cycle, innings, lastPlayedOver }) {
  const result = await Prediction.updateMany(
    {
      matchId,
      cycle,
      innings,
      over: { $gt: lastPlayedOver },
      status: 'pending',
    },
    { $set: { status: 'void', points: 0 } },
  );
  return result.modifiedCount || 0;
}

export async function getLeaderboard(matchId, { limit = 50 } = {}) {
  const rows = await Prediction.aggregate([
    { $match: { matchId, status: 'scored' } },
    {
      $group: {
        _id: '$userId',
        name: { $last: '$userName' },
        points: { $sum: '$points' },
        scoredCount: { $sum: 1 },
        exactCount: { $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] } },
      },
    },
    { $sort: { points: -1, exactCount: -1, name: 1 } },
    { $limit: limit },
    {
      $project: {
        _id: 0,
        userId: { $toString: '$_id' },
        name: 1,
        points: 1,
        scoredCount: 1,
        exactCount: 1,
      },
    },
  ]);

  return rows;
}

export async function handleBallForPredictions(ballPayload, { broadcast = null } = {}) {
  const { matchId, cycle, events } = ballPayload;
  if (!events) return false;

  let changed = false;
  if (events.overEnded || events.inningsEnded) {
    const scored = await scoreCompletedOver({
      matchId,
      cycle,
      innings: events.inningsNumber,
      over: events.overNumber,
      overRuns: events.overRuns,
    });
    if (scored > 0) changed = true;
  }

  if (events.inningsEnded) {
    const voided = await voidUnplayedOvers({
      matchId,
      cycle,
      innings: events.inningsNumber,
      lastPlayedOver: events.overNumber,
    });
    if (voided > 0) changed = true;
  }

  if (changed && typeof broadcast === 'function') {
    const leaderboard = await getLeaderboard(matchId);
    broadcast(matchId, { type: 'leaderboard', matchId, leaderboard });
  }

  return changed;
}
