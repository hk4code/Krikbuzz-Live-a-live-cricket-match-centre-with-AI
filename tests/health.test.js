import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';

const rawBaseUrl = process.env.BASE_URL;
const baseUrl = rawBaseUrl && rawBaseUrl.startsWith('http') ? rawBaseUrl : null;
const target = baseUrl || createApp();

describe('Health & base app setup', () => {
  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await request(target).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('sets helmet security headers allowing same-origin WebSocket', async () => {
    const res = await request(target).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    if (!baseUrl) {
      expect(res.headers['content-security-policy']).toContain('ws:');
      expect(res.headers['content-security-policy']).toContain('wss:');
    }
  });

  it('returns 404 JSON for unknown /api routes', async () => {
    const res = await request(target).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});
