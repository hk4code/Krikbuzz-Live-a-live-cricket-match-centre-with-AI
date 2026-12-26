import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import {
  DEFAULT_TEAMS,
  applyDelivery,
  createInitialInningsState,
  generateRandomDelivery,
} from './cricketRules.js';

const matchLocks = new Map();

function withMatchLock(matchId, fn) {
  const prev = matchLocks.get(matchId) || Promise.resolve();
  const next = prev.then(fn, fn);
  matchLocks.set(matchId, next.finally(() => {
    if (matchLocks.get(matchId) === next) matchLocks.delete(matchId);
  }));
  return next;
}

export async function ensureDemoMatch() {
  const existing = await Match.findOne({ matchId: 'demo' });
  if (existing) return existing;

  return Match.create({
    matchId: 'demo',
    title: 'India vs Australia — Live T20',
    format: 'T20',
    status: 'live',
    cycle: 1,
    lastSeq: 0,
    teams: DEFAULT_TEAMS,
    state: createInitialInningsState({ teams: DEFAULT_TEAMS, innings: 1, target: null }),
  });
}

export async function generateNextBall(matchId, { delivery = null, onBall = null } = {}) {
  return withMatchLock(matchId, async () => {
    const match = matchId === 'demo'
      ? await ensureDemoMatch()
      : await Match.findOne({ matchId });
    if (!match) {
      const err = new Error('Match not found');
      err.status = 404;
      throw err;
    }

    const chosenDelivery = delivery || generateRandomDelivery();
    const { ball: computed, nextState, events } = applyDelivery(
      match.state,
      chosenDelivery,
      match.teams?.length ? match.teams : DEFAULT_TEAMS,
    );

    // Strictly monotonic seq persisted on Match so restarts never reset seq
    const nextSeq = match.lastSeq + 1;
    const cyclePlayed = match.cycle;
    const nextCycle = events.newCycle ? match.cycle + 1 : match.cycle;

    const ballDoc = await Ball.create({
      matchId: match.matchId,
      seq: nextSeq,
      cycle: cyclePlayed,
      ...computed,
    });

    match.lastSeq = nextSeq;
    match.cycle = nextCycle;
    match.state = nextState;
    match.markModified('state');
    await match.save();

    const payload = {
      type: 'ball',
      matchId: match.matchId,
      seq: ballDoc.seq,
      cycle: ballDoc.cycle,
      innings: ballDoc.innings,
      over: ballDoc.over,
      ballInOver: ballDoc.ballInOver,
      isLegal: ballDoc.isLegal,
      runsOffBat: ballDoc.runsOffBat,
      extraRuns: ballDoc.extraRuns,
      extraType: ballDoc.extraType,
      totalRuns: ballDoc.totalRuns,
      isWicket: ballDoc.isWicket,
      batter: ballDoc.batter,
      bowler: ballDoc.bowler,
      scoreAfter: ballDoc.scoreAfter,
      wicketsAfter: ballDoc.wicketsAfter,
      oversAfter: ballDoc.oversAfter,
      runRateAfter: ballDoc.runRateAfter,
      commentary: ballDoc.commentary,
      commentarySource: ballDoc.commentarySource,
      state: nextState,
      matchCycle: nextCycle,
      events,
      createdAt: ballDoc.createdAt.toISOString(),
    };

    if (typeof onBall === 'function') {
      await onBall(payload);
    }

    return { ball: payload, match, events };
  });
}

export function startDemoSimulator({ intervalMs = 3000, onBall = null, canRunTick = null } = {}) {
  let timer = null;
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    try {
      if (typeof canRunTick === 'function' && !canRunTick()) {
        return;
      }
      await generateNextBall('demo', { onBall });
    } catch (err) {
      console.error('Simulator tick failed:', err.message);
    } finally {
      if (!stopped) {
        timer = setTimeout(tick, intervalMs);
        timer.unref?.();
      }
    }
  };

  ensureDemoMatch()
    .then(() => {
      if (!stopped) {
        timer = setTimeout(tick, intervalMs);
        timer.unref?.();
      }
    })
    .catch((err) => console.error('Failed to initialize demo match:', err.message));

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
