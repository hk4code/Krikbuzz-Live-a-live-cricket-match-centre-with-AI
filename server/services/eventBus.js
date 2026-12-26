import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';

const RENEW_LUA = `
  if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("PEXPIRE", KEYS[1], ARGV[2])
  else
    return 0
  end
`;

const RELEASE_LUA = `
  if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
  else
    return 0
  end
`;

export function createInProcessBus() {
  const listeners = new Map();
  const locks = new Map();

  return {
    mode: 'in-process',
    async publish(channel, payload) {
      const set = listeners.get(channel);
      if (!set) return;
      const encoded = typeof payload === 'string' ? payload : JSON.stringify(payload);
      for (const fn of set) fn(encoded);
    },
    async subscribe(channel, handler) {
      let set = listeners.get(channel);
      if (!set) {
        set = new Set();
        listeners.set(channel, set);
      }
      set.add(handler);
    },
    async tryAcquireOrRenewLock(key, ownerId, ttlMs) {
      const now = Date.now();
      const existing = locks.get(key);
      if (!existing || existing.expiresAt <= now || existing.ownerId === ownerId) {
        locks.set(key, { ownerId, expiresAt: now + ttlMs });
        return true;
      }
      return false;
    },
    async releaseLock(key, ownerId) {
      const existing = locks.get(key);
      if (existing && existing.ownerId === ownerId) {
        locks.delete(key);
      }
    },
    async checkRateLimit() {
      return null; // fall back to in-memory sliding window limiter
    },
    async close() {
      listeners.clear();
      locks.clear();
    },
  };
}

export async function createRedisBus(redisUrl) {
  const cmd = createClient({ url: redisUrl });
  const sub = cmd.duplicate();
  await Promise.all([cmd.connect(), sub.connect()]);

  return {
    mode: 'redis',
    async publish(channel, payload) {
      const encoded = typeof payload === 'string' ? payload : JSON.stringify(payload);
      await cmd.publish(channel, encoded);
    },
    async subscribe(channel, handler) {
      await sub.subscribe(channel, (message) => handler(message));
    },
    async tryAcquireOrRenewLock(key, ownerId, ttlMs) {
      const renewed = await cmd.eval(RENEW_LUA, {
        keys: [key],
        arguments: [ownerId, String(ttlMs)],
      });
      if (renewed === 1) return true;

      const acquired = await cmd.set(key, ownerId, { NX: true, PX: ttlMs });
      return acquired === 'OK';
    },
    async releaseLock(key, ownerId) {
      await cmd.eval(RELEASE_LUA, {
        keys: [key],
        arguments: [ownerId],
      });
    },
    async checkRateLimit(key, windowMs, max) {
      const now = Date.now();
      const cutoff = now - windowMs;
      const member = `${now}-${randomUUID().slice(0, 8)}`;
      await cmd.zRemRangeByScore(key, 0, cutoff);
      const count = await cmd.zCard(key);
      if (count >= max) return { allowed: false };
      await cmd.zAdd(key, { score: now, value: member });
      await cmd.pExpire(key, windowMs + 1000);
      return { allowed: true };
    },
    async close() {
      await Promise.allSettled([sub.quit(), cmd.quit()]);
    },
  };
}

export async function createEventBus(redisUrl) {
  if (redisUrl && redisUrl.trim()) {
    return createRedisBus(redisUrl.trim());
  }
  return createInProcessBus();
}

export function startLeaderElector({ bus, lockKey = 'krikbuzz:sim:leader', ttlMs = 6000, renewMs = 2000 }) {
  const ownerId = randomUUID();
  let leading = false;
  let stopped = false;

  const beat = async () => {
    if (stopped) return;
    try {
      leading = await bus.tryAcquireOrRenewLock(lockKey, ownerId, ttlMs);
    } catch {
      leading = false;
    }
  };

  beat();
  const timer = setInterval(beat, renewMs);
  timer.unref?.();

  return {
    ownerId,
    isLeader: () => leading,
    async stop() {
      stopped = true;
      clearInterval(timer);
      if (leading) {
        await bus.releaseLock(lockKey, ownerId).catch(() => {});
        leading = false;
      }
    },
  };
}
