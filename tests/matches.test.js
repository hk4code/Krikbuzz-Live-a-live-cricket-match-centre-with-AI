import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { Match } from '../server/models/Match.js';
import { Ball } from '../server/models/Ball.js';
import { User } from '../server/models/User.js';
import { ensureDemoMatch } from '../server/services/simulator.js';
import { seedDemoUsers } from '../server/services/seedUsers.js';
import { getLiveBaseUrl, startTestDB, stopTestDB } from './helpers.js';

const baseUrl = getLiveBaseUrl();

describe('M2 Matches, Balls API & Simulate', () => {
  let app;
  let adminToken;
  let fanToken;

  beforeAll(async () => {
    if (baseUrl) {
      app = baseUrl;
      return;
    }
    await startTestDB();
    app = createApp();
  });

  afterAll(async () => {
    if (!baseUrl) await stopTestDB();
  });

  beforeEach(async () => {
    if (baseUrl) return;
    await Match.deleteMany({});
    await Ball.deleteMany({});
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
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@krikbuzz.demo',
      password: 'admin-password',
    });
    const fanLogin = await request(app).post('/api/auth/login').send({
      email: 'fan@krikbuzz.demo',
      password: 'fan-password',
    });
    adminToken = adminLogin.body.token;
    fanToken = fanLogin.body.token;
  });

  it('GET /api/matches returns demo match', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    expect(res.body.matches.some((m) => (m.matchId || m.id) === 'demo')).toBe(true);
  });

  if (!baseUrl) {
    it('blocks unauthenticated (401) and fan (403) on POST /api/matches/:id/simulate', async () => {
      const noAuth = await request(app).post('/api/matches/demo/simulate').send({});
      expect(noAuth.status).toBe(401);

      const fanAuth = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({});
      expect(fanAuth.status).toBe(403);
    });

    it('advances balls monotonically, returns since=<seq> ascending, and validates bad since', async () => {
      const sim = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ count: 3, delivery: { runsOffBat: 4, extraRuns: 0, extraType: null, isWicket: false } });

      expect(sim.status).toBe(200);
      expect(sim.body.balls.map((b) => b.seq)).toEqual([1, 2, 3]);
      expect(sim.body.lastSeq).toBe(3);

      const since1 = await request(app).get('/api/matches/demo/balls?since=1');
      expect(since1.status).toBe(200);
      expect(since1.body.balls.map((b) => b.seq)).toEqual([2, 3]);

      const badSince = await request(app).get('/api/matches/demo/balls?since=-5');
      expect(badSince.status).toBe(400);
    });

    it('configures unique (matchId, seq) and 6-hour demo TTL indexes on Ball', async () => {
      await Ball.syncIndexes();
      const indexes = await Ball.collection.indexes();
      const seqIdx = indexes.find((i) => i.key.matchId === 1 && i.key.seq === 1);
      expect(seqIdx?.unique).toBe(true);

      const ttlIdx = indexes.find((i) => i.key.createdAt === 1);
      expect(ttlIdx?.expireAfterSeconds).toBe(21600);
      expect(ttlIdx?.partialFilterExpression).toEqual({ matchId: 'demo' });
    });
  }
});
