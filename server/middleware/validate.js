import { AppError } from '../utils/errors.js';

/**
 * Validates a JSON request body with a Zod schema and replaces req.body with
 * the parsed value so controllers only ever see normalized input.
 */
export function validateBody(schema) {
  return function validateBodyMiddleware(req, res, next) {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const path = first?.path?.join('.');
      const message = first?.message || 'Invalid request body.';
      return next(new AppError(path ? `${path}: ${message}` : message, 400));
    }
    req.body = parsed.data;
    return next();
  };
}
