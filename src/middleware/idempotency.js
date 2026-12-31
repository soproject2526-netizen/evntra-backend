/**
 * Lightweight Idempotency-Key middleware for financial mutations.
 * Prevents duplicate orders/payments/withdrawals from rapid client retries.
 */
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 5000;
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

function createIdempotencyMiddleware({ ttlMs = DEFAULT_TTL_MS } = {}) {
  const store = new Map();

  function prune(now) {
    for (const [k, entry] of store.entries()) {
      if (now - entry.createdAt > ttlMs) {
        store.delete(k);
      }
    }
    while (store.size > MAX_ENTRIES) {
      const firstKey = store.keys().next().value;
      store.delete(firstKey);
    }
  }

  return (req, res, next) => {
    const rawKey = req.headers['idempotency-key'];
    if (rawKey === undefined || rawKey === null || rawKey === '') {
      return next();
    }

    if (typeof rawKey !== 'string' || !KEY_PATTERN.test(rawKey.trim())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Idempotency-Key header format',
      });
    }

    const now = Date.now();
    prune(now);

    const scopeUser = req.user?.id ? `u:${req.user.id}` : 'anon';
    const cacheKey = `${scopeUser}:${req.method}:${req.baseUrl || ''}${req.path || ''}:${rawKey.trim()}`;
    const existing = store.get(cacheKey);

    if (existing) {
      if (existing.pending) {
        return res.status(409).json({
          success: false,
          message: 'A request with this Idempotency-Key is already in progress',
        });
      }
      res.setHeader('X-Idempotent-Replay', 'true');
      return res.status(existing.status).json(existing.body);
    }

    store.set(cacheKey, { pending: true, createdAt: now });

    const originalJson = res.json.bind(res);
    res.json = (body) => {
      const status = res.statusCode || 200;
      if (status < 500) {
        store.set(cacheKey, { pending: false, status, body, createdAt: Date.now() });
      } else {
        store.delete(cacheKey);
      }
      return originalJson(body);
    };

    res.on('close', () => {
      const cur = store.get(cacheKey);
      if (cur && cur.pending) {
        store.delete(cacheKey);
      }
    });

    return next();
  };
}

module.exports = { createIdempotencyMiddleware, idempotency: createIdempotencyMiddleware() };
