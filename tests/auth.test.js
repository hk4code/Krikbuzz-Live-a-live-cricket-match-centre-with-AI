import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { User } from '../server/models/User.js';
import { requireAuth, requireRole } from '../server/middleware/auth.js';
import { seedDemoUsers } from '../server/services/seedUsers.js';
import { getLiveBaseUrl, startTestDB, stopTestDB } from './helpers.js';

const baseUrl = getLiveBaseUrl();

describe('M1 Auth & Roles', () => {
  let app;

  beforeAll(async () => {
    if (baseUrl) {
      app = baseUrl;
      return;
    }
    await startTestDB();
    app = createApp({ auth: { loginLimitMax: 5, loginLimitWindowMs: 60_000 } });
    // Mount a temporary test-only admin endpoint before 404 handler via a fresh sub-app below
  });

  afterAll(async () => {
    if (!baseUrl) {
      await stopTestDB();
    }
  });

  beforeEach(async () => {
    if (!baseUrl) {
      await User.deleteMany({});
    }
  });

  it('signs up a new user and always forces role to fan', async () => {
    const email = `fan-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    const res = await request(app).post('/api/auth/signup').send({
      email,
      password: 'password123',
      name: 'Test Fan',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user).toMatchObject({ email, name: 'Test Fan', role: 'fan' });
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('returns 409 on duplicate signup email', async () => {
    const email = `dup-${Date.now()}@example.com`;
    const first = await request(app).post('/api/auth/signup').send({
      email,
      password: 'password123',
      name: 'First',
    });
    expect(first.status).toBe(201);

    const second = await request(app).post('/api/auth/signup').send({
      email: email.toUpperCase(),
      password: 'password456',
      name: 'Second',
    });
    expect(second.status).toBe(409);
  });

  it('returns 400 on bad signup or login input', async () => {
    const badEmail = await request(app).post('/api/auth/signup').send({
      email: 'not-an-email',
      password: 'password123',
      name: 'Bad',
    });
    expect(badEmail.status).toBe(400);

    const shortPw = await request(app).post('/api/auth/signup').send({
      email: 'ok@example.com',
      password: '123',
      name: 'Short',
    });
    expect(shortPw.status).toBe(400);

    const badLogin = await request(app).post('/api/auth/login').send({
      email: 'ok@example.com',
    });
    expect(badLogin.status).toBe(400);
  });

  it('logs in with valid credentials and returns 401 on wrong password', async () => {
    const email = `login-${Date.now()}@example.com`;
    await request(app).post('/api/auth/signup').send({
      email,
      password: 'password123',
      name: 'Login User',
    });

    const ok = await request(app).post('/api/auth/login').send({
      email,
      password: 'password123',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    expect(ok.body.user.role).toBe('fan');

    const bad = await request(app).post('/api/auth/login').send({
      email,
      password: 'wrong-password',
    });
    expect(bad.status).toBe(401);
  });

  if (!baseUrl) {
    it('enforces requireAuth (401) and requireRole (403 for fan, 200 for admin)', async () => {
      const express = (await import('express')).default;
      const roleApp = express();
      roleApp.get('/admin-only', requireAuth, requireRole('admin'), (_req, res) => {
        res.json({ ok: true });
      });

      const seeded = await seedDemoUsers({
        adminEmail: 'admin@krikbuzz.demo',
        adminPassword: 'admin-password',
        adminName: 'Admin',
        fanEmail: 'fan@krikbuzz.demo',
        fanPassword: 'fan-password',
        fanName: 'Fan',
      });
      expect(seeded).toHaveLength(2);

      // Idempotent second call creates no duplicates
      await seedDemoUsers({
        adminEmail: 'admin@krikbuzz.demo',
        adminPassword: 'admin-password',
        adminName: 'Admin',
        fanEmail: 'fan@krikbuzz.demo',
        fanPassword: 'fan-password',
        fanName: 'Fan',
      });
      expect(await User.countDocuments()).toBe(2);

      const noToken = await request(roleApp).get('/admin-only');
      expect(noToken.status).toBe(401);

      const badToken = await request(roleApp)
        .get('/admin-only')
        .set('Authorization', 'Bearer not-a-real-jwt');
      expect(badToken.status).toBe(401);

      const fanLogin = await request(app).post('/api/auth/login').send({
        email: 'fan@krikbuzz.demo',
        password: 'fan-password',
      });
      const fanAccess = await request(roleApp)
        .get('/admin-only')
        .set('Authorization', `Bearer ${fanLogin.body.token}`);
      expect(fanAccess.status).toBe(403);

      const adminLogin = await request(app).post('/api/auth/login').send({
        email: 'admin@krikbuzz.demo',
        password: 'admin-password',
      });
      const adminAccess = await request(roleApp)
        .get('/admin-only')
        .set('Authorization', `Bearer ${adminLogin.body.token}`);
      expect(adminAccess.status).toBe(200);
      expect(adminAccess.body).toEqual({ ok: true });
    });

    it('rate limits repeated login requests with 429', async () => {
      const limiterApp = createApp({ auth: { loginLimitMax: 3, loginLimitWindowMs: 60_000 } });
      for (let i = 0; i < 3; i += 1) {
        const res = await request(limiterApp).post('/api/auth/login').send({
          email: 'nobody@example.com',
          password: 'wrong-password',
        });
        expect(res.status).toBe(401);
      }
      const blocked = await request(limiterApp).post('/api/auth/login').send({
        email: 'nobody@example.com',
        password: 'wrong-password',
      });
      expect(blocked.status).toBe(429);
    });
  }
});
