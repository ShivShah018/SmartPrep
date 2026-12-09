import { AppError } from '../utils/errors.js';

/**
 * Small in-process fixed-window rate limiter.
 *
 * This is intentionally dependency-free and suitable for a single Node process.
 * A multi-instance deployment should move counters to Redis or a shared store.
 */
export function rateLimit({ windowMs = 60_000, max = 60, keyPrefix = 'global', message } = {}) {
  const buckets = new Map();

  // Periodically drop expired buckets so the map cannot grow without bound.
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, Math.max(windowMs, 60_000));
  if (typeof cleanup.unref === 'function') cleanup.unref();

  return function rateLimitMiddleware(req, res, next) {
    const identity = req.user?.id || req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${identity}`;
    const now = Date.now();
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return next(new AppError(message || 'Too many requests. Please slow down and try again shortly.', 429));
    }

    return next();
  };
}
