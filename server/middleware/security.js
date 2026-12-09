/**
 * Baseline security headers. Kept dependency-free so the app can be deployed
 * behind any proxy without adding a second configuration surface.
 */
export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}

export function requestLogger(req, res, next) {
  const startedAt = process.hrtime.bigint();
  const requestId = req.headers['x-request-id'] || cryptoRandomId();
  res.setHeader('X-Request-Id', requestId);
  req.requestId = requestId;

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    // Never log request bodies, query strings, tokens or uploaded content.
    console.log(
      `[http] id=${requestId} method=${req.method} path=${req.route?.path || req.path} status=${res.statusCode} duration=${durationMs.toFixed(1)}ms`
    );
  });

  next();
}

function cryptoRandomId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
