import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { Match } from '../server/models/Match.js';
import { Ball } from '../server/models/Ball.js';
import { Prediction } from '../server/models/Prediction.js';
import { User } from '../server/models/User.js';
import { ensureDemoMatch, generateNextBall, startDemoSimulator } from '../server/services/simulator.js';
import { handleBallForPredictions } from '../server/services/predictions.js';
import { seedDemoUsers } from '../server/services/seedUsers.js';
import { checkLocalModeration } from '../server/services/moderation.js';
import { verifyReplyNumbers } from '../server/services/askFacts.js';
import { createLlmClient } from '../server/services/llm.js';
import { validateEnv } from '../server/config/env.js';
import { startTestDB, stopTestDB } from './helpers.js';

describe('Audit findings regression tests', () => {
  let app;
  let adminToken;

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
    await Prediction.deleteMany({});
    await User.deleteMany({});
    await ensureDemoMatch();
    await seedDemoUsers({
      adminEmail: 'admin@krikbuzz.demo',
      adminPassword: 'admin-password',
      adminName: 'Admin',
      fanEmail: 'fan@krikbuzz.demo',
      fanPassword: 'fan-password',
      fanName: 'Fan',
    });
    const login = await request(app).post('/api/auth/login').send({
      email: 'admin@krikbuzz.demo',
      password: 'admin-password',
    });
    adminToken = login.body.token;
  });

  it('P0-1: unknown matchId on /simulate returns 404 without crashing lock, and validates delivery', async () => {
    const unknown = await request(app)
      .post('/api/matches/nope/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(unknown.status).toBe(404);

    const badDelivery = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ delivery: { runsOffBat: 99, extraType: 'invalid' } });
    expect(badDelivery.status).toBe(400);

    const ok = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(ok.status).toBe(200);
    expect(ok.body.lastSeq).toBe(1);
  });

  it('P0-2: recovers from a half-saved ball at lastSeq + 1 without stalling', async () => {
    // Simulate Ball.create succeeding at seq=1 while match.save() failed (match.lastSeq still 0)
    await Ball.create({
      matchId: 'demo',
      seq: 1,
      cycle: 1,
      innings: 1,
      over: 1,
      ballInOver: 1,
      isLegal: true,
      runsOffBat: 4,
      extraRuns: 0,
      extraType: null,
      totalRuns: 4,
      isWicket: false,
      batter: 'A. Sharma',
      bowler: 'M. Starc',
      scoreAfter: 4,
      wicketsAfter: 0,
      oversAfter: '0.1',
      runRateAfter: 24,
      commentary: 'FOUR!',
    });

    const res = await generateNextBall('demo', {
      delivery: { runsOffBat: 2, extraRuns: 0, extraType: null, isWicket: false },
    });
    expect(res.ball.seq).toBe(2);
    expect(res.ball.scoreAfter).toBe(6);
    expect(res.match.lastSeq).toBe(2);
  });

  it('P0-2b: publishes recovered half-saved over-ending ball through onBall and scores predictions', async () => {
    const fanSignup = await request(app).post('/api/auth/signup').send({
      email: 'recover-fan@example.com',
      password: 'password123',
      name: 'Recover Fan',
    });
    const predRes = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanSignup.body.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(predRes.status).toBe(201);

    const onBall = (b) => handleBallForPredictions(b);
    for (let i = 0; i < 5; i += 1) {
      await generateNextBall('demo', {
        delivery: { runsOffBat: 1, extraRuns: 0, extraType: null, isWicket: false },
        onBall,
      });
    }

    // Half-saved 6th ball of over 1 (total 7 runs -> '6-10' exact match) without match.save()
    await Ball.create({
      matchId: 'demo',
      seq: 6,
      cycle: 1,
      innings: 1,
      over: 1,
      ballInOver: 6,
      isLegal: true,
      runsOffBat: 2,
      extraRuns: 0,
      extraType: null,
      totalRuns: 2,
      isWicket: false,
      batter: 'S. Gill',
      bowler: 'M. Starc',
      scoreAfter: 7,
      wicketsAfter: 0,
      oversAfter: '1.0',
      runRateAfter: 7,
      commentary: '2 runs',
    });

    const publishedSeqs = [];
    await generateNextBall('demo', {
      delivery: { runsOffBat: 0, extraRuns: 0, extraType: null, isWicket: false },
      onBall: async (b) => {
        publishedSeqs.push(b.seq);
        await onBall(b);
      },
    });

    expect(publishedSeqs).toEqual([6, 7]);
    const scored = await Prediction.findById(predRes.body.prediction.id).lean();
    expect(scored.status).toBe('scored');
    expect(scored.actualRuns).toBe(7);
    expect(scored.points).toBe(10);
  });

  it('P0-3: simulator compensates for processing time so ball gaps stay <= 300 ms in fast test', async () => {
    const timestamps = [];
    const sim = startDemoSimulator({
      intervalMs: 250,
      onBall: async () => {
        timestamps.push(Date.now());
        await new Promise((r) => setTimeout(r, 60));
      },
    });

    await new Promise((r) => setTimeout(r, 700));
    sim.stop();

    expect(timestamps.length).toBeGreaterThanOrEqual(2);
    const gap = timestamps[1] - timestamps[0];
    expect(gap).toBeLessThanOrEqual(280);
  });

  it('P1-7/8/9: Ask handles innings break, player/over/sixes queries, and refuses off-topic', async () => {
    // Bowl 10 wickets in innings 1 (6 runs total) -> innings break (innings 2, 0 balls bowled)
    for (let i = 0; i < 10; i += 1) {
      await generateNextBall('demo', {
        delivery: { runsOffBat: i === 0 ? 6 : 0, extraRuns: 0, extraType: null, isWicket: true },
      });
    }

    const innBreak = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the current score?' });
    expect(innBreak.status).toBe(200);
    expect(innBreak.body.answer).toContain('AUS');
    expect(innBreak.body.answer).not.toContain('6/10');

    // Now bowl 1st ball of innings 2: T. Head hits 4 off J. Bumrah
    await generateNextBall('demo', {
      delivery: { runsOffBat: 4, extraRuns: 0, extraType: null, isWicket: false },
    });

    const playerRuns = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many runs did T. Head score?' });
    expect(playerRuns.status).toBe(200);
    expect(playerRuns.body.answer).toContain('T. Head');
    expect(playerRuns.body.answer).toContain('4');

    const sixes = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many sixes?' });
    expect(sixes.status).toBe(200);
    expect(sixes.body.answer).toContain('0');

    // Bowl 5 dot balls to complete over 1 of innings 2 (score 4/0 < target 7), and verify score after 1 over + bowler wickets
    for (let i = 0; i < 5; i += 1) {
      await generateNextBall('demo', {
        delivery: { runsOffBat: 0, extraRuns: 0, extraType: null, isWicket: false },
      });
    }
    const after1 = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What was the score after 1 overs?' });
    expect(after1.status).toBe(200);
    expect(after1.body.answer).toContain('4/0');

    const bowlerWkts = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many wickets has J. Bumrah taken?' });
    expect(bowlerWkts.status).toBe(200);
    expect(bowlerWkts.body.answer).toContain('J. Bumrah');
    expect(bowlerWkts.body.answer).toContain('0 wickets');

    const offTopic = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the president of France?' });
    expect(offTopic.status).toBe(200);
    expect(offTopic.body.source).toBe('guard');
  });

  it('P1-8: rate limits /ask requests with 429', async () => {
    const limitedApp = createApp({ llm: createLlmClient({ apiKey: '' }) });
    for (let i = 0; i < 20; i += 1) {
      const r = await request(limitedApp).post('/api/matches/demo/ask').send({ question: 'score?' });
      expect(r.status).toBe(200);
    }
    const blocked = await request(limitedApp).post('/api/matches/demo/ask').send({ question: 'score?' });
    expect(blocked.status).toBe(429);
  });

  it('P1-8b: verifyReplyNumbers rejects swapped bowler figures and swapped/unrelated team totals (with or without slash)', async () => {
    const facts = {
      score: 10,
      wickets: 2,
      overs: '1.0',
      runRate: 10,
      batters: [{ name: 'T. Head', runs: 8, balls: 4, fours: 2, sixes: 0 }],
      bowlers: [{ name: 'J. Bumrah', wickets: 1, runs: 6, overs: '1.0', legalBalls: 6 }],
      oversBreakdown: [{ over: 1, overRuns: 10, cumulativeRuns: 10, cumulativeWickets: 2 }],
    };

    expect(verifyReplyNumbers('AUS are 10/2 and J. Bumrah took 1 wicket for 6 runs.', facts)).toBe(true);
    // Swapped team total (with slash and without slash)
    expect(verifyReplyNumbers('AUS are 2/10 in 1.0 overs.', facts)).toBe(false);
    expect(verifyReplyNumbers('AUS have 2 runs for 10 wickets.', facts)).toBe(false);
    // Unrelated number from facts used as team runs without a slash
    expect(verifyReplyNumbers('AUS have 8 runs for 2 wickets.', facts)).toBe(false);
    expect(verifyReplyNumbers('IND have 6 runs for 2 wickets.', facts)).toBe(false);
    // Swapped bowler figures (attributing batter's 8 runs or team's 2 wickets to Bumrah)
    expect(verifyReplyNumbers('J. Bumrah took 2 wickets for 8 runs.', facts)).toBe(false);

    // End-to-end /ask with LLM returning "AUS have 8 runs for 2 wickets" falls back to code-built summary
    await generateNextBall('demo', {
      delivery: { runsOffBat: 4, extraRuns: 0, extraType: null, isWicket: false },
    });
    const badLlmApp = createApp({
      llm: createLlmClient({
        generateFn: async () => 'IND have 1 runs for 0 wickets.',
      }),
    });
    const askRes = await request(badLlmApp)
      .post('/api/matches/demo/ask')
      .send({ question: 'Give me a batting performance analysis' });
    expect(askRes.status).toBe(200);
    expect(askRes.body.source).toBe('fallback');
    expect(askRes.body.answer).toContain('4/0');
  });

  it('P1-10: moderation handles English, Hindi, and Hinglish word variants while allowing benign words', () => {
    expect(checkLocalModeration('I love masala chai').flagged).toBe(false);
    expect(checkLocalModeration('Salah is a great player').flagged).toBe(false);
    expect(checkLocalModeration('Classy shot by Kohli').flagged).toBe(false);

    // English variants (including plurals and inflections)
    expect(checkLocalModeration('You are an IDIOT!').flagged).toBe(true);
    expect(checkLocalModeration('You are all idiots').flagged).toBe(true);
    expect(checkLocalModeration('what a fucker').flagged).toBe(true);
    expect(checkLocalModeration('shitty umpiring').flagged).toBe(true);
    expect(checkLocalModeration('stop bitching').flagged).toBe(true);
    expect(checkLocalModeration('what sh1t bowling').flagged).toBe(true);
    expect(checkLocalModeration('total @sshole').flagged).toBe(true);

    // Hindi (Devanagari) variants
    expect(checkLocalModeration('अरे गधा!').flagged).toBe(true);
    expect(checkLocalModeration('चूतिया मत बनो').flagged).toBe(true);
    expect(checkLocalModeration('ये सब कमीने हैं').flagged).toBe(true);
    expect(checkLocalModeration('कुत्ते कहीं के').flagged).toBe(true);

    // Hinglish variants
    expect(checkLocalModeration('bc!').flagged).toBe(true);
    expect(checkLocalModeration('saala!').flagged).toBe(true);
    expect(checkLocalModeration('saale log').flagged).toBe(true);
    expect(checkLocalModeration('kaminey').flagged).toBe(true);
    expect(checkLocalModeration('kya chutiyapa hai').flagged).toBe(true);
    expect(checkLocalModeration('chut1ya').flagged).toBe(true);
    expect(checkLocalModeration('g@ndu').flagged).toBe(true);
  });

  it('P2: validateEnv refuses production startup without a strong JWT_SECRET', () => {
    expect(() =>
      validateEnv({ nodeEnv: 'production', jwtSecret: 'dev-placeholder-change-in-production' }),
    ).toThrow();
    expect(() => validateEnv({ nodeEnv: 'production', jwtSecret: 'short' })).toThrow();
    expect(() =>
      validateEnv({ nodeEnv: 'production', jwtSecret: 'a-very-strong-random-production-secret-32chars' }),
    ).not.toThrow();
  });
});
