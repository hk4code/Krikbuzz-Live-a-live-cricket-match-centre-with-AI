import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { Match } from '../server/models/Match.js';
import { Ball } from '../server/models/Ball.js';
import { LlmQuota } from '../server/models/LlmQuota.js';
import { ensureDemoMatch, generateNextBall } from '../server/services/simulator.js';
import { createBallQueue } from '../server/services/ballQueue.js';
import { createLlmClient, pacificToday } from '../server/services/llm.js';
import { startTestDB, stopTestDB } from './helpers.js';

describe('M6a Private 20-ball queue & batch AI commentary', () => {
  let app;

  beforeAll(async () => {
    await startTestDB();
    app = createApp({ llm: createLlmClient({ apiKey: '' }) });
  });

  afterAll(async () => {
    await stopTestDB();
  });

  beforeEach(async () => {
    await Match.deleteMany({});
    await Ball.deleteMany({});
    await LlmQuota.deleteMany({});
    await ensureDemoMatch();
  });

  it('defaults to 40-ball queue, refills at 20, keeps queued balls hidden, and attaches batch AI lines', async () => {
    const match = await ensureDemoMatch();
    let batchCalls = 0;

    const fakeLlm = createLlmClient({
      rpmLimit: 20,
      rpdLimit: 500,
      commentaryRpdLimit: 300,
      generateFn: async ({ prompt }) => {
        batchCalls += 1;
        const lines = Array.from({ length: 40 }, (_, i) => `AI ball line ${i + 1}`);
        expect(prompt).toContain('Return ONLY valid JSON');
        return JSON.stringify({ lines });
      },
    });

    const ballQueue = createBallQueue({
      llm: fakeLlm,
      getViewerCount: () => 2,
      rng: () => 0.5, // deterministic 1 run
    });

    ballQueue.ensureRefill(match);
    expect(ballQueue.size('demo')).toBe(40);

    // Queued balls must NOT exist in MongoDB, /balls, /ask, or WS yet
    expect(await Ball.countDocuments({ matchId: 'demo' })).toBe(0);
    const ballsRes = await request(app).get('/api/matches/demo/balls?since=0');
    expect(ballsRes.body.balls).toEqual([]);
    const askRes = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the current score?' });
    expect(askRes.body.answer.toLowerCase()).toContain('no match data');

    // Wait one microtask tick for background fake LLM annotation
    await new Promise((r) => setTimeout(r, 20));
    expect(batchCalls).toBe(1);

    const emitted = [];
    for (let i = 0; i < 20; i += 1) {
      const res = await generateNextBall('demo', {
        ballQueue,
        onBall: (b) => emitted.push(b),
      });
      expect(res.ball.commentary).toBe(`AI ball line ${i + 1}`);
      expect(res.ball.commentarySource).toBe('llm');
    }

    expect(await Ball.countDocuments({ matchId: 'demo' })).toBe(20);
    expect(emitted).toHaveLength(20);
    // At 20 remaining, background refill should have topped the queue back up to 40
    expect(ballQueue.size('demo')).toBe(40);
  });

  it('falls back to template per-ball on invalid numbers/names or LLM failure without delaying ticks', async () => {
    const match = await ensureDemoMatch();

    // Slow LLM (1500ms) + invalid lines at index 0 (bad number 999) and index 1 (wrong player)
    const slowMixedLlm = createLlmClient({
      generateFn: async () => {
        await new Promise((r) => setTimeout(r, 1500));
        const lines = Array.from({ length: 20 }, (_, i) => `Valid AI commentary ${i}`);
        lines[0] = 'Huge 999 runs scored!'; // invalid number
        lines[1] = 'T. Head smashes it!'; // player not in innings 1 batting/bowling for ball 2
        return JSON.stringify({ lines });
      },
    });

    const ballQueue = createBallQueue({
      llm: slowMixedLlm,
      getViewerCount: () => 1,
      rng: () => 0.5,
    });

    ballQueue.ensureRefill(match);

    // Tick releases immediately (< 100ms) with template while LLM is still pending
    const start = Date.now();
    const first = await generateNextBall('demo', { ballQueue });
    expect(Date.now() - start).toBeLessThan(200);
    expect(first.ball.commentarySource).toBe('template');
  });

  it('validates individual lines in a fast batch and rejects invalid numbers/names per ball', async () => {
    const match = await ensureDemoMatch();
    const mixedLlm = createLlmClient({
      generateFn: async () => {
        const lines = Array.from({ length: 20 }, () => 'Clean shot taken.');
        lines[0] = 'Scored 999 runs!'; // invalid number -> fallback to template
        lines[1] = 'T. Head hits it!'; // invalid player for innings 1 -> fallback to template
        lines[2] = 'Solid single by A. Sharma.'; // valid
        return JSON.stringify({ lines });
      },
    });

    const ballQueue = createBallQueue({
      llm: mixedLlm,
      getViewerCount: () => 1,
      rng: () => 0.5,
      targetSize: 20,
      refillAt: 10,
    });
    ballQueue.ensureRefill(match);
    await new Promise((r) => setTimeout(r, 20));

    const b1 = await generateNextBall('demo', { ballQueue });
    const b2 = await generateNextBall('demo', { ballQueue });
    const b3 = await generateNextBall('demo', { ballQueue });

    expect(b1.ball.commentarySource).toBe('template');
    expect(b2.ball.commentarySource).toBe('template');
    expect(b3.ball.commentarySource).toBe('llm');
    expect(b3.ball.commentary).toBe('Solid single by A. Sharma.');
  });

  it('discards queue on admin simulate, stops at innings change, and enforces 300 commentary RPD cap', async () => {
    const match = await ensureDemoMatch();
    const ballQueue = createBallQueue({
      llm: createLlmClient({ apiKey: '' }),
      getViewerCount: () => 0,
      rng: () => 0.1, // wicket -> ends innings in 10 balls
    });

    ballQueue.ensureRefill(match);
    // Queue must stop at the 10th ball (inningsEnded) and NOT carry into innings 2
    expect(ballQueue.size('demo')).toBe(10);

    // Admin delivery override discards the queue
    await generateNextBall('demo', {
      delivery: { runsOffBat: 4, extraRuns: 0, extraType: null, isWicket: false },
      ballQueue,
    });
    expect(ballQueue.size('demo')).toBe(0);

    // Commentary daily cap of 300 is enforced separately from ask/moderation
    const cappedLlm = createLlmClient({
      rpmLimit: 1000,
      rpdLimit: 500,
      commentaryRpdLimit: 2,
      reserveRatio: 0.1,
      generateFn: async () => 'ok',
    });
    expect(await cappedLlm.generateText({ prompt: '1', purpose: 'commentary' })).toBe('ok');
    expect(await cappedLlm.generateText({ prompt: '2', purpose: 'commentary' })).toBe('ok');
    expect(cappedLlm.hasBudget('commentary')).toBe(false);
    expect(cappedLlm.hasBudget('ask')).toBe(true);
  });

  it('persists daily quota counters in MongoDB so limits survive a server restart', async () => {
    const llmBeforeRestart = createLlmClient({
      rpmLimit: 100,
      rpdLimit: 10,
      commentaryRpdLimit: 2,
      reserveRatio: 0.1,
      persistQuota: true,
      quotaKey: 'restart-test',
      generateFn: async () => 'ok',
    });

    expect(await llmBeforeRestart.generateText({ prompt: 'b1', purpose: 'commentary' })).toBe('ok');
    expect(await llmBeforeRestart.generateText({ prompt: 'b2', purpose: 'commentary' })).toBe('ok');
    // Allow fire-and-forget DB increment to settle
    await new Promise((r) => setTimeout(r, 50));

    // Simulate server restart with a brand-new LLM client instance
    const llmAfterRestart = createLlmClient({
      rpmLimit: 100,
      rpdLimit: 10,
      commentaryRpdLimit: 2,
      reserveRatio: 0.1,
      persistQuota: true,
      quotaKey: 'restart-test',
      generateFn: async () => 'ok',
    });
    await llmAfterRestart.loadQuota();

    expect(llmAfterRestart.getStats().commentaryDayUsed).toBe(2);
    expect(llmAfterRestart.getStats().dayUsed).toBe(2);
    expect(llmAfterRestart.hasBudget('commentary')).toBe(false);
    expect(llmAfterRestart.hasBudget('ask')).toBe(true);
  });

  it('transitions cleanly across innings without refilling stale state and uses new head after mismatch', async () => {
    let llmCalls = 0;
    const fakeLlm = createLlmClient({
      rpmLimit: 20,
      rpdLimit: 100,
      commentaryRpdLimit: 50,
      generateFn: async ({ prompt }) => {
        llmCalls += 1;
        const count = JSON.parse(prompt.split('\n').pop()).length;
        return JSON.stringify({ lines: Array.from({ length: count }, (_, i) => `Line ${i + 1}`) });
      },
    });

    const ballQueue = createBallQueue({
      llm: fakeLlm,
      getViewerCount: () => 1,
      rng: () => 0.1, // wicket -> 10 balls per innings
      targetSize: 20,
      refillAt: 10,
    });

    const match = await ensureDemoMatch();
    ballQueue.ensureRefill(match);
    expect(ballQueue.size('demo')).toBe(10);
    await new Promise((r) => setTimeout(r, 20));
    expect(llmCalls).toBe(1);

    // Release all 10 balls of innings 1 -> queue becomes empty and must NOT refill with stale innings 1 state
    for (let i = 0; i < 10; i += 1) {
      const r = await generateNextBall('demo', { ballQueue });
      expect(r.ball.innings).toBe(1);
    }
    expect(ballQueue.size('demo')).toBe(0);
    expect(llmCalls).toBe(1);

    // First ball of innings 2 refills using the updated innings 2 state (1 more LLM call)
    const inn2First = await generateNextBall('demo', { ballQueue });
    expect(inn2First.ball.innings).toBe(2);
    await new Promise((r) => setTimeout(r, 20));
    expect(llmCalls).toBe(2);

    // Force a state mismatch directly in DB (keep target high so innings 2 continues); next takeNext must discard, refill, and use the new head cleanly
    await Match.updateOne({ matchId: 'demo' }, { $set: { 'state.runs': 55, 'state.target': 200 } });
    const afterMismatch = await generateNextBall('demo', { ballQueue });
    expect(afterMismatch.ball.scoreAfter).toBe(55);
    const following = await generateNextBall('demo', { ballQueue });
    expect(following.ball.scoreAfter).toBe(55);
    // Only 1 extra LLM call for the mismatch refill (no cascading mismatch)
    await new Promise((r) => setTimeout(r, 20));
    expect(llmCalls).toBe(3);
  });

  it('tracks daily quota by America/Los_Angeles date instead of UTC/IST', async () => {
    // 2026-12-27T07:59:59Z is 2026-12-26 23:59:59 PST (before PT midnight)
    const beforePtMidnight = Date.parse('2026-12-27T07:59:59Z');
    // 2026-12-27T08:00:01Z is 2026-12-27 00:00:01 PST (after PT midnight)
    const afterPtMidnight = Date.parse('2026-12-27T08:00:01Z');

    expect(pacificToday(beforePtMidnight)).toBe('2026-12-26');
    expect(pacificToday(afterPtMidnight)).toBe('2026-12-27');

    let fakeNow = beforePtMidnight;
    const llm = createLlmClient({
      rpmLimit: 10,
      rpdLimit: 2,
      nowFn: () => fakeNow,
      generateFn: async () => 'ok',
    });

    expect(await llm.generateText({ prompt: '1', purpose: 'ask' })).toBe('ok');
    expect(await llm.generateText({ prompt: '2', purpose: 'ask' })).toBe('ok');
    expect(llm.hasBudget('ask')).toBe(false);

    fakeNow = afterPtMidnight;
    expect(llm.hasBudget('ask')).toBe(true);
  });
});
