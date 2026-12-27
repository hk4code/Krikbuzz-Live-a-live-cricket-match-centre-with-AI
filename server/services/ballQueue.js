import { env } from '../config/env.js';
import { DEFAULT_TEAMS, applyDelivery, generateRandomDelivery } from './cricketRules.js';
import { requestBatchCommentary } from './commentary.js';

export const QUEUE_TARGET = env.ballQueueSize || 40;
export const REFILL_THRESHOLD = env.ballQueueRefillAt || 20;

export function createBallQueue({
  llm = null,
  getViewerCount = () => 0,
  rng = Math.random,
  targetSize = QUEUE_TARGET,
  refillAt = REFILL_THRESHOLD,
  batchTimeoutMs = env.llmBatchTimeoutMs || 20_000,
} = {}) {
  // Private in-memory queues keyed by matchId; never persisted or exposed to API/WS/Ask
  const queues = new Map();

  function getEntry(matchId) {
    let entry = queues.get(matchId);
    if (!entry) {
      entry = { items: [], generation: 0, annotating: false };
      queues.set(matchId, entry);
    }
    return entry;
  }

  function discard(matchId) {
    const entry = queues.get(matchId);
    if (!entry) return;
    entry.items = [];
    entry.generation += 1;
    entry.annotating = false;
  }

  function statesMatch(item, state) {
    if (!item || !state) return false;
    return (
      item.expectedInnings === state.innings &&
      item.expectedLegalBalls === state.legalBalls &&
      item.expectedRuns === state.runs &&
      item.expectedWickets === state.wickets
    );
  }

  function buildUpToTarget(match, entry) {
    const teams = match.teams?.length ? match.teams : DEFAULT_TEAMS;
    let cursorState = entry.items.length > 0
      ? entry.items[entry.items.length - 1].nextState
      : match.state;

    // Never queue across an innings change
    if (entry.items.length > 0 && entry.items[entry.items.length - 1].events.inningsEnded) {
      return [];
    }

    const added = [];
    while (entry.items.length < targetSize) {
      const delivery = generateRandomDelivery(rng);
      const { ball: computed, nextState, events } = applyDelivery(cursorState, delivery, teams);
      const item = {
        expectedInnings: cursorState.innings,
        expectedLegalBalls: cursorState.legalBalls,
        expectedRuns: cursorState.runs,
        expectedWickets: cursorState.wickets,
        delivery,
        computed,
        nextState,
        events,
        commentary: computed.commentary,
        commentarySource: 'template',
      };
      entry.items.push(item);
      added.push(item);
      cursorState = nextState;

      if (events.inningsEnded) break;
    }
    return added;
  }

  function annotateInBackground(matchId, entry, itemsToAnnotate, teams) {
    if (!itemsToAnnotate.length || !llm) return;
    const viewers = typeof getViewerCount === 'function' ? getViewerCount(matchId) : 0;
    if (viewers <= 0 || !llm.isEnabled() || !llm.hasBudget('commentary')) return;

    const gen = entry.generation;
    entry.annotating = true;

    Promise.resolve()
      .then(async () => {
        const lines = await requestBatchCommentary({
          balls: itemsToAnnotate.map((it) => it.computed),
          teams,
          llm,
          timeoutMs: batchTimeoutMs,
        });
        if (entry.generation !== gen) return;
        for (let i = 0; i < itemsToAnnotate.length; i += 1) {
          if (lines[i]) {
            itemsToAnnotate[i].commentary = lines[i];
            itemsToAnnotate[i].commentarySource = 'llm';
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (entry.generation === gen) {
          entry.annotating = false;
        }
      });
  }

  function ensureRefill(match) {
    const entry = getEntry(match.matchId);
    if (entry.items.length > refillAt || entry.annotating) return;

    const teams = match.teams?.length ? match.teams : DEFAULT_TEAMS;
    const added = buildUpToTarget(match, entry);
    if (added.length > 0) {
      annotateInBackground(match.matchId, entry, added, teams);
    }
  }

  function takeNext(match) {
    const entry = getEntry(match.matchId);
    if (entry.items.length === 0) {
      ensureRefill(match);
    }

    let head = entry.items[0];
    if (!head) return null;

    if (!statesMatch(head, match.state)) {
      discard(match.matchId);
      ensureRefill(match);
      head = entry.items[0];
      if (!head) return null;
    }

    entry.items.shift();
    if (entry.items.length > 0 && entry.items.length <= refillAt) {
      ensureRefill(match);
    }
    return head;
  }

  return {
    discard,
    ensureRefill,
    takeNext,
    size(matchId) {
      return queues.get(matchId)?.items.length || 0;
    },
  };
}
