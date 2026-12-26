import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Match } from '../server/models/Match.js';
import { Ball } from '../server/models/Ball.js';
import { InningsSummary } from '../server/models/InningsSummary.js';
import { ensureDemoMatch, generateNextBall } from '../server/services/simulator.js';
import { generateInningsSummary } from '../server/services/inningsSummary.js';
import { createLlmClient } from '../server/services/llm.js';
import { startTestDB, stopTestDB } from './helpers.js';

describe('G2 Innings summary', () => {
  beforeAll(async () => {
    await startTestDB();
    await InningsSummary.syncIndexes();
  });

  afterAll(async () => {
    await stopTestDB();
  });

  beforeEach(async () => {
    await Match.deleteMany({});
    await Ball.deleteMany({});
    await InningsSummary.deleteMany({});
    await ensureDemoMatch();
  });

  it('stores and broadcasts exactly 3 highlights with template fallback when LLM fails', async () => {
    for (let i = 0; i < 6; i += 1) {
      await generateNextBall('demo', {
        delivery: { runsOffBat: i === 0 ? 4 : 1, extraRuns: 0, extraType: null, isWicket: i === 5 },
      });
    }

    const broadcasted = [];
    const failingLlm = createLlmClient({
      generateFn: async () => {
        throw new Error('LLM unavailable');
      },
    });

    const summary = await generateInningsSummary({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      llm: failingLlm,
      broadcast: (_matchId, payload) => broadcasted.push(payload),
    });

    expect(summary).not.toBeNull();
    expect(summary.type).toBe('innings_summary');
    expect(summary.highlights).toHaveLength(3);
    expect(summary.source).toBe('template');
    expect(summary.totalRuns).toBe(9);
    expect(summary.wickets).toBe(1);
    expect(broadcasted).toHaveLength(1);
    expect(await InningsSummary.countDocuments({ matchId: 'demo', cycle: 1, innings: 1 })).toBe(1);
  });
});
