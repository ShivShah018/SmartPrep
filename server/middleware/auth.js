import { AppError } from '../utils/errors.js';
import { verifyAuthToken } from '../services/auth.service.js';
import { config } from '../config.js';

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

/**
 * Authenticates an API request and attaches `req.user`.
 * `AUTH_REQUIRED=false` is only honoured outside production and exists for
 * local demos; it never grants access to another user's data because the
 * routes still require an explicit user id from this middleware.
 */
export function requireAuth(req, res, next) {
  if (!config.authRequired) {
    req.user = { id: 'local-dev-user', email: 'local@smartprep.invalid' };
    return next();
  }

  const token = extractBearerToken(req);
  if (!token) return next(new AppError('Authentication required.', 401));

  const user = verifyAuthToken(token);
  if (!user) return next(new AppError('Invalid or expired authentication token.', 401));

  req.user = user;
  return next();
}

export function optionalAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (token) {
    const user = verifyAuthToken(token);
    if (user) req.user = user;
  }
  next();
}
