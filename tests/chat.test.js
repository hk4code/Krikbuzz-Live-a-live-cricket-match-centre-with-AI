import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { ChatMessage } from '../server/models/ChatMessage.js';
import { User } from '../server/models/User.js';
import { checkLocalModeration, moderateText } from '../server/services/moderation.js';
import { startTestDB, stopTestDB } from './helpers.js';

describe('M5 Chat & Moderation', () => {
  let app;
  let fanToken;
  let broadcasted = [];

  beforeAll(async () => {
    await startTestDB();
    app = createApp({
      broadcast: (_matchId, payload) => broadcasted.push(payload),
    });
  });

  afterAll(async () => {
    await stopTestDB();
  });

  beforeEach(async () => {
    broadcasted = [];
    await ChatMessage.deleteMany({});
    await User.deleteMany({});
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'chatter@example.com',
      password: 'password123',
      name: 'Chatter <script>',
    });
    fanToken = signup.body.token;
  });

  it('detects English, Hindi, and Hinglish abuse locally', () => {
    expect(checkLocalModeration('What a great shot!').flagged).toBe(false);
    expect(checkLocalModeration('you are such an idiot').flagged).toBe(true);
    expect(checkLocalModeration('ye kya bakwas hai').flagged).toBe(true);
    expect(checkLocalModeration('chut1ya player').flagged).toBe(true);
    expect(checkLocalModeration('अरे गधा').flagged).toBe(true);
  });

  it('falls back to local moderation when LLM fails or times out', async () => {
    const failResult = await moderateText('Nice batting!', {
      llmModerate: async () => {
        throw new Error('429 quota exceeded');
      },
      timeoutMs: 100,
    });
    expect(failResult.flagged).toBe(false);
    expect(failResult.source).toBe('local-fallback');

    const timeoutResult = await moderateText('Great six!', {
      llmModerate: () => new Promise((resolve) => setTimeout(() => resolve({ flagged: true }), 500)),
      timeoutMs: 50,
    });
    expect(timeoutResult.flagged).toBe(false);
    expect(timeoutResult.source).toBe('local-fallback');
  });

  it('blocks abuse with 422 and never stores or broadcasts it', async () => {
    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'you idiot!' });

    expect(res.status).toBe(422);
    expect(await ChatMessage.countDocuments()).toBe(0);
    expect(broadcasted).toHaveLength(0);
  });

  it('requires auth (401), validates empty text (400), and escapes HTML output', async () => {
    const noAuth = await request(app).post('/api/matches/demo/chat').send({ text: 'Hi' });
    expect(noAuth.status).toBe(401);

    const empty = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: '   ' });
    expect(empty.status).toBe(400);

    const ok = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: '<b>Six!</b>' });
    expect(ok.status).toBe(201);
    expect(ok.body.message.text).toBe('&lt;b&gt;Six!&lt;/b&gt;');
    expect(ok.body.message.userName).toBe('Chatter &lt;script&gt;');
    expect(broadcasted).toHaveLength(1);
    expect(broadcasted[0].type).toBe('chat');
  });

  it('enforces 5 messages per 10 seconds sliding window (429)', async () => {
    for (let i = 1; i <= 5; i += 1) {
      const res = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `msg ${i}` });
      expect(res.status).toBe(201);
    }

    const blocked = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'msg 6' });
    expect(blocked.status).toBe(429);
  });
});
