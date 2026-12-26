import { WebSocketServer, WebSocket } from 'ws';
import { Ball } from '../models/Ball.js';
import { serializeBall } from '../routes/matches.js';

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_BUFFERED_BYTES = 256 * 1024;
const MAX_ENCODED_CACHE = 7500;

export function createWsHub(server, { heartbeatMs = HEARTBEAT_INTERVAL_MS } = {}) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const rooms = new Map(); // matchId -> Set<WebSocket>
  // Cache serialized ball JSON once per (matchId, seq) so large replay fan-outs avoid repeated JSON.stringify
  const encodedBallCache = new Map();

  function cacheEncodedBall(matchId, seq, encoded) {
    const key = `${matchId}:${seq}`;
    encodedBallCache.set(key, encoded);
    if (encodedBallCache.size > MAX_ENCODED_CACHE) {
      const oldestKey = encodedBallCache.keys().next().value;
      encodedBallCache.delete(oldestKey);
    }
  }

  function getEncodedBall(doc) {
    const key = `${doc.matchId}:${doc.seq}`;
    let encoded = encodedBallCache.get(key);
    if (!encoded) {
      encoded = JSON.stringify(serializeBall(doc));
      cacheEncodedBall(doc.matchId, doc.seq, encoded);
    }
    return encoded;
  }

  function getRoom(matchId) {
    let set = rooms.get(matchId);
    if (!set) {
      set = new Set();
      rooms.set(matchId, set);
    }
    return set;
  }

  function removeSocket(matchId, ws) {
    const room = rooms.get(matchId);
    if (!room) return;
    room.delete(ws);
    if (room.size === 0) rooms.delete(matchId);
  }

  function sendSafe(ws, data) {
    if (ws.readyState !== WebSocket.OPEN) return;
    // Drop slow consumers so one stalled socket cannot exhaust server memory
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      ws.terminate();
      return;
    }
    ws.send(data);
  }

  // Serialize once per broadcast rather than once per connected client
  function broadcast(matchId, payload) {
    if (payload?.type === 'commentary' && Number.isInteger(payload.seq)) {
      // Invalidate cached ball JSON even if no clients are currently connected
      encodedBallCache.delete(`${matchId}:${payload.seq}`);
    }

    const room = rooms.get(matchId);
    if (!room || room.size === 0) return 0;

    const encoded = typeof payload === 'string' ? payload : JSON.stringify(payload);
    if (payload?.type === 'ball' && Number.isInteger(payload.seq)) {
      cacheEncodedBall(matchId, payload.seq, encoded);
    }
    let sent = 0;

    for (const ws of room) {
      if (ws._replaying) {
        if (payload && payload.type === 'ball' && Number.isInteger(payload.seq)) {
          ws._replayBuffer.push({ seq: payload.seq, encoded });
        } else {
          ws._replayBuffer.push({ seq: null, encoded });
        }
        continue;
      }
      if (payload?.type === 'ball' && Number.isInteger(payload.seq) && payload.seq <= ws._lastSentSeq) {
        continue;
      }
      sendSafe(ws, encoded);
      if (payload?.type === 'ball' && Number.isInteger(payload.seq)) {
        ws._lastSentSeq = payload.seq;
      }
      sent += 1;
    }

    return sent;
  }

  async function replayAndFlush(ws, matchId, since) {
    // Subscribe & buffer BEFORE querying MongoDB so no live ball slips between query and subscribe
    const docs = await Ball.find({ matchId, seq: { $gt: since } })
      .sort({ seq: 1 })
      .lean();

    for (const doc of docs) {
      if (doc.seq > ws._lastSentSeq) {
        sendSafe(ws, getEncodedBall(doc));
        ws._lastSentSeq = doc.seq;
      }
    }

    // Flush buffered live messages in order, skipping any seq already sent during replay
    ws._replayBuffer.sort((a, b) => {
      if (a.seq === null && b.seq === null) return 0;
      if (a.seq === null) return 1;
      if (b.seq === null) return -1;
      return a.seq - b.seq;
    });

    for (const item of ws._replayBuffer) {
      if (item.seq !== null && item.seq <= ws._lastSentSeq) continue;
      sendSafe(ws, item.encoded);
      if (item.seq !== null) ws._lastSentSeq = item.seq;
    }

    ws._replayBuffer = [];
    ws._replaying = false;
  }

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const rawSince = url.searchParams.get('since');
    const since = rawSince !== null && /^\d+$/.test(rawSince) ? Number(rawSince) : 0;

    ws.isAlive = true;
    ws._matchId = matchId;
    ws._replaying = true;
    ws._replayBuffer = [];
    ws._lastSentSeq = since;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('close', () => removeSocket(matchId, ws));
    ws.on('error', () => removeSocket(matchId, ws));

    getRoom(matchId).add(ws);

    replayAndFlush(ws, matchId, since).catch((err) => {
      console.error('WS replay failed:', err.message);
      ws.close(1011, 'Replay failed');
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref?.();

  wss.on('close', () => clearInterval(heartbeat));

  return {
    broadcast,
    viewerCount(matchId) {
      return rooms.get(matchId)?.size || 0;
    },
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) {
        ws.terminate();
      }
      return new Promise((resolve) => wss.close(() => resolve()));
    },
  };
}
