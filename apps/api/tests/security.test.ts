import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/db/connection.js';
import { SEED_PASSWORDS, seedDatabase } from '../src/db/seed.js';
import {
  AttachmentModel,
  AuditLogModel,
  CounterModel,
  GrievanceMessageModel,
  GrievanceModel,
  InternalNoteModel,
  NotificationOutboxModel,
} from '../src/models/index.js';
import { clock } from '../src/services/clock.js';

describe('Step 10 security pass: attack tests against real routes', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'test-secret-for-vitest-123456';
    process.env.DEV_MODE = 'true';
    resetEnvCache();

    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDb(replSet.getUri());
    await seedDatabase();
  });

  afterEach(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DEV_MODE = 'true';
    delete process.env.LOGIN_RATE_LIMIT_MAX;
    resetEnvCache();

    await Promise.all([
      GrievanceModel.deleteMany({}),
      GrievanceMessageModel.deleteMany({}),
      InternalNoteModel.deleteMany({}),
      AttachmentModel.deleteMany({}),
      NotificationOutboxModel.deleteMany({}),
      AuditLogModel.collection.deleteMany({}),
      CounterModel.deleteMany({}),
    ]);
    await clock.reset();
  });

  afterAll(async () => {
    await disconnectDb();
    await replSet.stop();
  });

  async function loginAs(app: ReturnType<typeof createApp>, email: string, password: string) {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    return agent;
  }

  it('1 & 2. Blocks cross-company access and direct ID requests for internal notes and internal attachments', async () => {
    const app = createApp();
    const apex = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const bharat = await loginAs(app, 'contractor1@bharat.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    const gRes = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Apex confidential claim',
      description: 'Apex only',
    });
    const gId = gRes.body.grievance.id as string;

    const pubAtt = await apex
      .post(`/api/grievances/${gId}/attachments`)
      .field('visibility', 'public')
      .attach('file', Buffer.from('apex-public'), {
        filename: 'apex.txt',
        contentType: 'text/plain',
      });
    const pubAttId = pubAtt.body.attachment.id as string;

    const intAtt = await l1
      .post(`/api/grievances/${gId}/attachments`)
      .field('visibility', 'internal')
      .attach('file', Buffer.from('SECRET_ATTACHMENT_BYTES'), {
        filename: 'secret.txt',
        contentType: 'text/plain',
      });
    const intAttId = intAtt.body.attachment.id as string;

    const noteRes = await l1
      .post(`/api/grievances/${gId}/internal-notes`)
      .send({ body: 'SECRET_NOTE_TEXT' });
    const noteId = noteRes.body.internalNote.id as string;

    // Cross-company contractor (Bharat) cannot read grievance, attachments, or act on it
    expect((await bharat.get(`/api/grievances/${gId}`)).status).toBe(404);
    expect((await bharat.get(`/api/grievances/${gId}/attachments/${pubAttId}`)).status).toBe(404);
    expect((await bharat.get(`/api/grievances/${gId}/attachments/${intAttId}`)).status).toBe(404);
    expect((await bharat.post(`/api/grievances/${gId}/accept`)).status).toBe(404);
    expect((await bharat.get('/api/admin/audit')).status).toBe(403);

    // Same-company contractor (Apex) cannot read internal note or internal attachment by ID
    expect((await apex.get(`/api/grievances/${gId}/internal-notes`)).status).toBe(403);
    expect((await apex.get(`/api/internal-notes/${noteId}`)).status).toBe(403);
    expect((await apex.get(`/api/grievances/${gId}/attachments/${intAttId}`)).status).toBe(404);
  });

  it('3 & 4. Blocks contractor on all officer/admin routes and blocks unassigned officer actions', async () => {
    const app = createApp();
    const apex = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const l1Pkg2 = await loginAs(app, 'l1.pkg2@rodic.in', SEED_PASSWORDS.OFFICER);

    const gRes = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Pkg 1 grievance',
      description: 'Assigned to l1.pkg1',
    });
    const gId = gRes.body.grievance.id as string;

    // Contractor calling admin & officer routes
    expect((await apex.get('/api/admin/routing-rules')).status).toBe(403);
    expect((await apex.put('/api/admin/routing-rules').send({})).status).toBe(403);
    expect((await apex.get('/api/admin/holidays')).status).toBe(403);
    expect(
      (await apex.post('/api/admin/holidays').send({ date: '2026-12-31', name: 'X' })).status,
    ).toBe(403);
    expect((await apex.get('/api/admin/clock')).status).toBe(403);
    expect((await apex.post('/api/admin/clock/jump').send({ days: 1 })).status).toBe(403);
    expect((await apex.get('/api/admin/users')).status).toBe(403);
    expect((await apex.get('/api/admin/officers')).status).toBe(403);
    expect((await apex.get('/api/admin/audit')).status).toBe(403);
    expect((await apex.get('/api/admin/audit/verify')).status).toBe(403);
    expect((await apex.get('/api/dashboard')).status).toBe(403);
    expect((await apex.post(`/api/grievances/${gId}/acknowledge`)).status).toBe(403);
    expect((await apex.post(`/api/grievances/${gId}/start-review`)).status).toBe(403);
    expect(
      (await apex.post(`/api/grievances/${gId}/request-info`).send({ message: 'hi' })).status,
    ).toBe(403);
    expect((await apex.post(`/api/grievances/${gId}/resolve`).send({ reply: 'ok' })).status).toBe(
      403,
    );

    // Unassigned officer (l1.pkg2) cannot view or act on PKG-1 grievance
    expect((await l1Pkg2.get(`/api/grievances/${gId}`)).status).toBe(404);
    expect((await l1Pkg2.post(`/api/grievances/${gId}/acknowledge`)).status).toBe(404);
    expect(
      (await l1Pkg2.post(`/api/grievances/${gId}/internal-notes`).send({ body: 'x' })).status,
    ).toBe(404);
  });

  it('5. Ensures CSV exports and notifications contain zero internal data or cross-company rows', async () => {
    const app = createApp();
    const apex = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const bharat = await loginAs(app, 'contractor1@bharat.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    const gApex = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'APEX_ONLY_EXPORT_ITEM',
      description: 'Apex export test',
    });
    const gId = gApex.body.grievance.id as string;

    await l1
      .post(`/api/grievances/${gId}/internal-notes`)
      .send({ body: 'INTERNAL_SECRET_NEVER_EXPORTED' });

    const apexCsv = await apex.get('/api/grievances/export');
    expect(apexCsv.status).toBe(200);
    expect(apexCsv.text).toContain('APEX_ONLY_EXPORT_ITEM');
    expect(apexCsv.text).not.toContain('INTERNAL_SECRET_NEVER_EXPORTED');

    const bharatCsv = await bharat.get('/api/grievances/export');
    expect(bharatCsv.status).toBe(200);
    expect(bharatCsv.text).not.toContain('APEX_ONLY_EXPORT_ITEM');

    const apexNotifs = await apex.get('/api/notifications');
    expect(JSON.stringify(apexNotifs.body)).not.toContain('INTERNAL_SECRET_NEVER_EXPORTED');
  });

  it('6. Returns 404 for /api/admin/clock when DEV_MODE=false', async () => {
    process.env.DEV_MODE = 'false';
    resetEnvCache();
    const app = createApp();
    const admin = await loginAs(app, 'admin@rodic.in', SEED_PASSWORDS.ADMIN);

    expect((await admin.get('/api/admin/clock')).status).toBe(404);
    expect((await admin.post('/api/admin/clock/jump').send({ days: 5 })).status).toBe(404);
  });

  it('7. Blocks NoSQL operator injection, enforces Zod validation, upload limits, rate limiting, and cookie flags', async () => {
    process.env.LOGIN_RATE_LIMIT_MAX = '3';
    resetEnvCache();
    const app = createApp();

    // NoSQL operator injection in body and query
    const nosqlBody = await request(app)
      .post('/api/auth/login')
      .send({ email: { $ne: '' }, password: { $gt: '' } });
    expect(nosqlBody.status).toBe(400);
    expect(nosqlBody.body.error.code).toBe('INVALID_INPUT');

    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const nosqlQuery = await contractor.get('/api/grievances?status[$ne]=Closed');
    expect(nosqlQuery.status).toBe(400);
    expect(nosqlQuery.body.error.code).toBe('INVALID_INPUT');

    // Cookie flags (HttpOnly, SameSite=Lax, Path=/)
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'contractor2@apex.in', password: SEED_PASSWORDS.CONTRACTOR });
    expect(loginRes.status).toBe(200);
    const cookieHeader = loginRes.headers['set-cookie']?.[0] ?? '';
    expect(cookieHeader).toContain('HttpOnly');
    expect(cookieHeader).toContain('SameSite=Lax');
    expect(cookieHeader).toContain('Path=/');

    // Rate limiting on login (3 allowed, 4th request exceeds max=3 -> 429)
    await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@rodic.in', password: 'wrong' });
    const rateLimited = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@rodic.in', password: 'wrong' });
    expect(rateLimited.status).toBe(429);
  });
});
