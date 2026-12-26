export function createSlidingWindowLimiter({ windowMs, max, keyFn, message }) {
  const hits = new Map();

  return (req, res, next) => {
    const now = Date.now();
    const key = keyFn(req);
    const cutoff = now - windowMs;

    const timestamps = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (timestamps.length >= max) {
      hits.set(key, timestamps);
      return res.status(429).json({ error: message || 'Too many requests' });
    }

    timestamps.push(now);
    hits.set(key, timestamps);

    // Opportunistic pruning prevents unbounded map growth on long-running servers
    if (hits.size > 1000) {
      for (const [k, list] of hits.entries()) {
        const alive = list.filter((ts) => ts > cutoff);
        if (alive.length === 0) hits.delete(k);
        else hits.set(k, alive);
      }
    }

    return next();
  };
}
