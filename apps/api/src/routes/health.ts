import os from 'node:os';
import { Router } from 'express';
import { getEnv } from '../config/env.js';
import { SLA_CONFIG } from '../config/sla.js';
import { isDbConnected } from '../db/connection.js';
import { clock } from '../services/clock.js';

const istFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: SLA_CONFIG.TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export const healthRouter = Router();

healthRouter.get(['/health', '/api/health'], async (_req, res, next) => {
  try {
    const dbConnected = isDbConnected();
    const clockState = await clock.getState();

    const statusCode = dbConnected ? 200 : 503;
    res.status(statusCode).json({
      status: dbConnected ? 'ok' : 'degraded',
      service: 'grievance-api',
      replica: os.hostname(),
      db: dbConnected ? 'connected' : 'disconnected',
      timezone: SLA_CONFIG.TIMEZONE,
      devMode: getEnv().DEV_MODE,
      clock: {
        mode: clockState.mode,
        now: clockState.now.toISOString(),
        ist: istFormatter.format(clockState.now),
      },
    });
  } catch (err) {
    next(err);
  }
});
