import type { NextFunction, Request, Response } from 'express';
import { AppError } from './errorHandler.js';

function hasForbiddenOperatorKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(hasForbiddenOperatorKey);
  }
  if (typeof value === 'object' && value !== null) {
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith('$') || key.includes('.')) {
        return true;
      }
      if (hasForbiddenOperatorKey(val)) {
        return true;
      }
    }
  }
  return false;
}

export function sanitizeNoSqlOperators(req: Request, _res: Response, next: NextFunction): void {
  if (
    hasForbiddenOperatorKey(req.body) ||
    hasForbiddenOperatorKey(req.query) ||
    hasForbiddenOperatorKey(req.params)
  ) {
    next(new AppError(400, 'INVALID_INPUT', 'Request contains forbidden query operator keys'));
    return;
  }
  next();
}
