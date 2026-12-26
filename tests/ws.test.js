import http from 'node:http';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { createWsHub } from '../server/ws/hub.js';
import { Match } from '../server/models/Match.js';
import { Ball } from '../server/models/Ball.js';
import { ensureDemoMatch, generateNextBall } from '../server/services/simulator.js';
import { startTestDB, stopTestDB } from './helpers.js';

function openClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()));
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

function waitForCount(messages, count, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (messages.length >= count) return resolve(messages);
      if (Date.now() - start > timeoutMs) {
        return reject(new Error(`Timed out waiting for ${count} msgs, got ${messages.length}`));
      }
      setTimeout(check, 10);
    };
    check();
  });
}

describe('M3 WebSocket hub & replay', () => {
  let server;
  let hub;
  let port;

  beforeAll(async () => {
    await startTestDB();
    const app = createApp({ onBall: (b) => hub?.broadcast(b.matchId, b) });
    server = http.createServer(app);
    hub = createWsHub(server, { heartbeatMs: 60_000 });
    await new Promise((resolve) => server.listen(0, resolve));
    port = server.address().port;
  });

  afterAll(async () => {
    await hub.close();
    await new Promise((resolve) => server.close(resolve));
    await stopTestDB();
  });

  beforeEach(async () => {
    await Match.deleteMany({});
    await Ball.deleteMany({});
    await ensureDemoMatch();
  });

  it('broadcasts each ball to 50 connected clients within 1 second', async () => {
    const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`;
    const clients = await Promise.all(Array.from({ length: 50 }, () => openClient(wsUrl)));

    try {
      const start = Date.now();
      const { ball } = await generateNextBall('demo', {
        onBall: (b) => hub.broadcast(b.matchId, b),
      });

      await Promise.all(clients.map((c) => waitForCount(c.messages, 1, 1000)));
      const elapsed = Date.now() - start;

      expect(elapsed).toBeLessThan(1000);
      for (const client of clients) {
        expect(client.messages[0].type).toBe('ball');
        expect(client.messages[0].seq).toBe(ball.seq);
      }
    } finally {
      clients.forEach((c) => c.ws.close());
    }
  });

  it('replays missed balls on reconnect with no gap, duplicate, or disorder', async () => {
    const onBall = (b) => hub.broadcast(b.matchId, b);

    const first = await openClient(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    await generateNextBall('demo', { onBall });
    await generateNextBall('demo', { onBall });
    await waitForCount(first.messages, 2, 1000);
    const lastSeq = first.messages[first.messages.length - 1].seq;
    expect(first.messages.map((m) => m.seq)).toEqual([1, 2]);
    first.ws.close();

    // Emit 3 balls while disconnected
    await generateNextBall('demo', { onBall });
    await generateNextBall('demo', { onBall });
    await generateNextBall('demo', { onBall });

    // Reconnect from lastSeq and receive 1 more live ball
    const reconnected = await openClient(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${lastSeq}`);
    try {
      await waitForCount(reconnected.messages, 3, 1000);
      await generateNextBall('demo', { onBall });
      await waitForCount(reconnected.messages, 4, 1000);

      const seqs = reconnected.messages.map((m) => m.seq);
      expect(seqs).toEqual([3, 4, 5, 6]);
    } finally {
      reconnected.ws.close();
    }
  });

  it('sends updated LLM commentary to reconnecting fans after cache invalidation', async () => {
    const onBall = (b) => hub.broadcast(b.matchId, b);
    await generateNextBall('demo', {
      delivery: { runsOffBat: 6, extraRuns: 0, extraType: null, isWicket: false },
      onBall,
    });

    // Simulate LLM commentary update persisted to DB and broadcast on WS
    const updatedText = 'Massive six launched cleanly over deep mid-wicket!';
    await Ball.updateOne(
      { matchId: 'demo', seq: 1 },
      { $set: { commentary: updatedText, commentarySource: 'llm' } },
    );
    hub.broadcast('demo', {
      type: 'commentary',
      matchId: 'demo',
      seq: 1,
      commentary: updatedText,
      source: 'llm',
    });

    const reconnected = await openClient(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    try {
      await waitForCount(reconnected.messages, 1, 1000);
      expect(reconnected.messages[0].seq).toBe(1);
      expect(reconnected.messages[0].commentary).toBe(updatedText);
      expect(reconnected.messages[0].commentarySource).toBe('llm');
    } finally {
      reconnected.ws.close();
    }
  });
});
