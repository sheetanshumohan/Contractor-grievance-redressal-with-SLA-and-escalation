import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { getEnv } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { createAdminRoutingRouter } from './routes/adminRouting.js';
import { createAuditRouter } from './routes/audit.js';
import { createAuthRouter } from './routes/auth.js';
import { createGrievancesRouter } from './routes/grievances.js';
import { healthRouter } from './routes/health.js';
import { createPackagesRouter } from './routes/packages.js';

export function createApp(): Express {
  const env = getEnv();
  const app = express();

  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(requestLogger);

  app.use(healthRouter);

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path === '/health' || req.path === '/api/health',
  });
  app.use('/api', apiLimiter);

  app.use('/api/auth', createAuthRouter());
  app.use('/api/packages', createPackagesRouter());
  app.use('/api/grievances', createGrievancesRouter());
  app.use('/api/admin', createAdminRoutingRouter());
  app.use('/api/admin/audit', createAuditRouter());
  app.use('/api/audit', createAuditRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
