import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { SLA_CONFIG } from '../src/config/sla.js';
import { connectDb, disconnectDb } from '../src/db/connection.js';
import { clock } from '../src/services/clock.js';

describe('health endpoint and error handling', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    resetEnvCache();

    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDb(replSet.getUri());
  });

  afterAll(async () => {
    await clock.reset();
    await disconnectDb();
    await replSet.stop();
  });

  it('GET /health returns 200 with DB connected and clock time', async () => {
    const fixed = new Date('2026-12-01T11:30:00+05:30');
    await clock.setFixed(fixed);

    const app = createApp();
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.db).toBe('connected');
    expect(res.body.timezone).toBe(SLA_CONFIG.TIMEZONE);
    expect(res.body.clock.mode).toBe('fixed');
    expect(res.body.clock.now).toBe(fixed.toISOString());
    expect(typeof res.body.replica).toBe('string');
  });

  it('GET /api/health also returns 200', async () => {
    const app = createApp();
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('returns structured 404 JSON from centralised error handler for unknown routes', async () => {
    const app = createApp();
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found: GET /api/does-not-exist',
      },
    });
  });
});
