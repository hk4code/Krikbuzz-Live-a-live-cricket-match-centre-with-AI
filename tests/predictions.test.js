import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { Match } from '../server/models/Match.js';
import { Ball } from '../server/models/Ball.js';
import { Prediction } from '../server/models/Prediction.js';
import { User } from '../server/models/User.js';
import { ensureDemoMatch, generateNextBall } from '../server/services/simulator.js';
import { handleBallForPredictions } from '../server/services/predictions.js';
import { seedDemoUsers } from '../server/services/seedUsers.js';
import { startTestDB, stopTestDB } from './helpers.js';

describe('M4 Predictions & Leaderboard API', () => {
  let app;
  let fanToken;
  let fan2Token;

  beforeAll(async () => {
    await startTestDB();
    app = createApp({
      onBall: async (ball) => {
        await handleBallForPredictions(ball);
      },
    });
    await Prediction.syncIndexes();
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
      fanName: 'Fan One',
    });

    const f1 = await request(app).post('/api/auth/login').send({
      email: 'fan@krikbuzz.demo',
      password: 'fan-password',
    });
    fanToken = f1.body.token;

    const f2 = await request(app).post('/api/auth/signup').send({
      email: 'fan2@krikbuzz.demo',
      password: 'fan2-password',
      name: 'Fan Two',
    });
    fan2Token = f2.body.token;
  });

  it('requires auth (401) and validates innings/over/bucket (400)', async () => {
    const noAuth = await request(app).post('/api/matches/demo/predictions').send({
      innings: 1,
      over: 1,
      bucket: '6-10',
    });
    expect(noAuth.status).toBe(401);

    const badBucket = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '99+' });
    expect(badBucket.status).toBe(400);

    const badOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 21, bucket: '6-10' });
    expect(badOver.status).toBe(400);
  });

  it('handles double submit race with exactly one 201 and one 409', async () => {
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ innings: 1, over: 1, bucket: '6-10' }),
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ innings: 1, over: 1, bucket: '6-10' }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
  });

  it('locks over 1 as soon as a wide is bowled', async () => {
    await generateNextBall('demo', {
      delivery: { runsOffBat: 0, extraRuns: 1, extraType: 'wide', isWicket: false },
    });

    const locked = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(locked.status).toBe(409);

    const nextOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(nextOver.status).toBe(201);
  });

  it('scores predictions at over end (incl. extras) and updates leaderboard', async () => {
    const p1 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(p1.status).toBe(201);

    const p2 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });
    expect(p2.status).toBe(201);

    const onBall = (ball) => handleBallForPredictions(ball);
    // 1 wide (1 run) + 6 singles (6 runs) = 7 runs -> bucket '6-10'
    await generateNextBall('demo', {
      delivery: { runsOffBat: 0, extraRuns: 1, extraType: 'wide', isWicket: false },
      onBall,
    });
    for (let i = 0; i < 6; i += 1) {
      await generateNextBall('demo', {
        delivery: { runsOffBat: 1, extraRuns: 0, extraType: null, isWicket: false },
        onBall,
      });
    }

    const lb = await request(app).get('/api/matches/demo/leaderboard');
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard).toHaveLength(2);
    expect(lb.body.leaderboard[0]).toMatchObject({ name: 'Fan One', points: 10, exactCount: 1 });
    expect(lb.body.leaderboard[1]).toMatchObject({ name: 'Fan Two', points: 3, exactCount: 0 });
  });

  it('voids unplayed overs when innings ends early (all out)', async () => {
    const pred = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 10, bucket: '6-10' });
    expect(pred.status).toBe(201);

    const onBall = (ball) => handleBallForPredictions(ball);
    for (let i = 0; i < 10; i += 1) {
      await generateNextBall('demo', {
        delivery: { runsOffBat: 0, extraRuns: 0, extraType: null, isWicket: true },
        onBall,
      });
    }

    const updated = await Prediction.findById(pred.body.prediction.id).lean();
    expect(updated.status).toBe('void');
    expect(updated.points).toBe(0);
  });
});
