import type { NextFunction, Request, Response } from 'express';
import { getEnv } from '../config/env.js';
import { clock } from '../services/clock.js';

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const startNs = process.hrtime.bigint();
  const env = getEnv();

  res.on('finish', () => {
    if (env.NODE_ENV === 'test') {
      return;
    }

    const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
    void clock
      .now()
      .then((now) => {
        console.log(
          JSON.stringify({
            timestamp: now.toISOString(),
            method: req.method,
            path: req.originalUrl,
            statusCode: res.statusCode,
            durationMs: Math.round(durationMs * 100) / 100,
          }),
        );
      })
      .catch(() => {
        console.log(
          JSON.stringify({
            method: req.method,
            path: req.originalUrl,
            statusCode: res.statusCode,
            durationMs: Math.round(durationMs * 100) / 100,
          }),
        );
      });
  });

  next();
}
