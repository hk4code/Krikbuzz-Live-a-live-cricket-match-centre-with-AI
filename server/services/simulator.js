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
  const tail = next.catch(() => {}).finally(() => {
    if (matchLocks.get(matchId) === tail) matchLocks.delete(matchId);
  });
  matchLocks.set(matchId, tail);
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

async function reconcileHalfSavedBalls(match, onBall = null) {
  const aheadBalls = await Ball.find({ matchId: match.matchId, seq: { $gt: match.lastSeq } })
    .sort({ seq: 1 })
    .lean();
  if (aheadBalls.length === 0) return;

  const teams = match.teams?.length ? match.teams : DEFAULT_TEAMS;
  const recoveredPayloads = [];

  for (const b of aheadBalls) {
    const { nextState, events } = applyDelivery(match.state, b, teams);
    match.lastSeq = b.seq;
    if (events.newCycle) match.cycle += 1;
    match.state = nextState;

    recoveredPayloads.push({
      type: 'ball',
      matchId: b.matchId,
      seq: b.seq,
      cycle: b.cycle,
      innings: b.innings,
      over: b.over,
      ballInOver: b.ballInOver,
      isLegal: b.isLegal,
      runsOffBat: b.runsOffBat,
      extraRuns: b.extraRuns,
      extraType: b.extraType,
      totalRuns: b.totalRuns,
      isWicket: b.isWicket,
      batter: b.batter,
      bowler: b.bowler,
      scoreAfter: b.scoreAfter,
      wicketsAfter: b.wicketsAfter,
      oversAfter: b.oversAfter,
      runRateAfter: b.runRateAfter,
      commentary: b.commentary,
      commentarySource: b.commentarySource,
      state: nextState,
      matchCycle: match.cycle,
      events,
      createdAt: b.createdAt instanceof Date ? b.createdAt.toISOString() : b.createdAt,
    });
  }

  match.markModified('state');
  await match.save();

  if (typeof onBall === 'function') {
    for (const payload of recoveredPayloads) {
      await onBall(payload);
    }
  }
}

export async function generateNextBall(matchId, { delivery = null, onBall = null, ballQueue = null } = {}) {
  return withMatchLock(matchId, async () => {
    const match = matchId === 'demo'
      ? await ensureDemoMatch()
      : await Match.findOne({ matchId });
    if (!match) {
      const err = new Error('Match not found');
      err.status = 404;
      throw err;
    }

    // Reconcile if a previous Ball.create succeeded but match.save() did not
    await reconcileHalfSavedBalls(match, onBall);

    // Explicit delivery (admin simulate) invalidates any pre-simulated lookahead queue
    if (delivery && ballQueue) {
      ballQueue.discard(match.matchId);
    }

    const queued = !delivery && ballQueue ? ballQueue.takeNext(match) : null;
    let computed;
    let nextState;
    let events;
    let commentarySource = 'template';

    if (queued) {
      computed = { ...queued.computed, commentary: queued.commentary };
      nextState = queued.nextState;
      events = queued.events;
      commentarySource = queued.commentarySource;
    } else {
      const chosenDelivery = delivery || generateRandomDelivery();
      ({ ball: computed, nextState, events } = applyDelivery(
        match.state,
        chosenDelivery,
        match.teams?.length ? match.teams : DEFAULT_TEAMS,
      ));
    }

    // Strictly monotonic seq persisted on Match so restarts never reset seq
    const nextSeq = match.lastSeq + 1;
    const cyclePlayed = match.cycle;
    const nextCycle = events.newCycle ? match.cycle + 1 : match.cycle;

    const ballDoc = await Ball.create({
      matchId: match.matchId,
      seq: nextSeq,
      cycle: cyclePlayed,
      ...computed,
      commentarySource,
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

export function startDemoSimulator({ intervalMs = 3000, onBall = null, canRunTick = null, ballQueue = null } = {}) {
  let timer = null;
  let stopped = false;
  // Leave a small margin and subtract processing time so inter-ball gaps stay <= intervalMs
  const targetIntervalMs = Math.max(50, intervalMs - Math.min(400, Math.floor(intervalMs * 0.15)));

  const tick = async () => {
    if (stopped) return;
    const startedAt = Date.now();
    try {
      if (typeof canRunTick === 'function' && !canRunTick()) {
        return;
      }
      await generateNextBall('demo', { onBall, ballQueue });
    } catch (err) {
      console.error('Simulator tick failed:', err.message);
    } finally {
      if (!stopped) {
        const elapsed = Date.now() - startedAt;
        const delay = Math.max(0, targetIntervalMs - elapsed);
        timer = setTimeout(tick, delay);
        timer.unref?.();
      }
    }
  };

  ensureDemoMatch()
    .then((match) => {
      if (!stopped) {
        if (ballQueue) ballQueue.ensureRefill(match);
        timer = setTimeout(tick, targetIntervalMs);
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
