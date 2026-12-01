import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/db/connection.js';
import { SEED_PASSWORDS, seedDatabase } from '../src/db/seed.js';
import {
  AuditLogModel,
  CompanyModel,
  EscalationModel,
  GRIEVANCE_CATEGORIES,
  HolidayModel,
  PackageModel,
  RoutingRuleModel,
  UserModel,
  nextGrievanceNumber,
} from '../src/models/index.js';
import { clock } from '../src/services/clock.js';
import { auditService } from '../src/services/auditService.js';

describe('models, auth, role middleware, unique indexes, and seed', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'test-secret-for-vitest-123456';
    resetEnvCache();

    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDb(replSet.getUri());
    await seedDatabase();
    // Run a second time to verify idempotency
    await seedDatabase();
  });

  afterAll(async () => {
    await disconnectDb();
    await replSet.stop();
  });

  it('seeds expected counts idempotently across all collections', async () => {
    expect(await UserModel.countDocuments({ role: 'admin' })).toBe(1);
    expect(await PackageModel.countDocuments()).toBe(3);
    expect(await CompanyModel.countDocuments()).toBe(2);
    expect(await UserModel.countDocuments({ role: 'contractor' })).toBe(4);
    expect(await UserModel.countDocuments({ role: 'l1_officer' })).toBe(3);
    expect(await UserModel.countDocuments({ role: 'l2_officer' })).toBe(2);
    expect(await UserModel.countDocuments({ role: 'l3_officer' })).toBe(2);
    expect(await HolidayModel.countDocuments()).toBeGreaterThanOrEqual(8);
    expect(await RoutingRuleModel.countDocuments()).toBe(3 * GRIEVANCE_CATEGORIES.length);
  });

  it('allows login, /me, and logout for every role with httpOnly cookie', async () => {
    const app = createApp();
    const accounts = [
      { email: 'admin@rodic.in', password: SEED_PASSWORDS.ADMIN, expectedRole: 'admin' },
      {
        email: 'contractor1@apex.in',
        password: SEED_PASSWORDS.CONTRACTOR,
        expectedRole: 'contractor',
      },
      { email: 'l1.pkg1@rodic.in', password: SEED_PASSWORDS.OFFICER, expectedRole: 'l1_officer' },
      { email: 'l2.north@rodic.in', password: SEED_PASSWORDS.OFFICER, expectedRole: 'l2_officer' },
      { email: 'l3.hq1@rodic.in', password: SEED_PASSWORDS.OFFICER, expectedRole: 'l3_officer' },
    ];

    for (const acc of accounts) {
      const agent = request.agent(app);
      const loginRes = await agent
        .post('/api/auth/login')
        .send({ email: acc.email, password: acc.password });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.user.role).toBe(acc.expectedRole);
      expect(loginRes.body.user.passwordHash).toBeUndefined();

      const setCookie = loginRes.headers['set-cookie']?.[0] ?? '';
      expect(setCookie).toContain('HttpOnly');

      const meRes = await agent.get('/api/auth/me');
      expect(meRes.status).toBe(200);
      expect(meRes.body.user.email).toBe(acc.email);
      expect(meRes.body.user.role).toBe(acc.expectedRole);

      const logoutRes = await agent.post('/api/auth/logout');
      expect(logoutRes.status).toBe(200);

      const meAfterLogout = await agent.get('/api/auth/me');
      expect(meAfterLogout.status).toBe(401);
    }
  });

  it('rejects invalid credentials and unauthenticated /me', async () => {
    const app = createApp();
    const badLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@rodic.in', password: 'WrongPassword!' });
    expect(badLogin.status).toBe(401);

    const noAuth = await request(app).get('/api/auth/me');
    expect(noAuth.status).toBe(401);
  });

  it('blocks wrong roles via requireRole middleware', async () => {
    const app = createApp();

    const contractorAgent = request.agent(app);
    await contractorAgent
      .post('/api/auth/login')
      .send({ email: 'contractor1@apex.in', password: SEED_PASSWORDS.CONTRACTOR });

    const contractorAdminAttempt = await contractorAgent.get('/api/auth/admin-check');
    expect(contractorAdminAttempt.status).toBe(403);
    expect(contractorAdminAttempt.body.error.code).toBe('FORBIDDEN');

    const contractorOfficerAttempt = await contractorAgent.get('/api/auth/officer-check');
    expect(contractorOfficerAttempt.status).toBe(403);

    const l1Agent = request.agent(app);
    await l1Agent
      .post('/api/auth/login')
      .send({ email: 'l1.pkg1@rodic.in', password: SEED_PASSWORDS.OFFICER });

    const l1AdminAttempt = await l1Agent.get('/api/auth/admin-check');
    expect(l1AdminAttempt.status).toBe(403);

    const l1OfficerOk = await l1Agent.get('/api/auth/officer-check');
    expect(l1OfficerOk.status).toBe(200);

    const adminAgent = request.agent(app);
    await adminAgent
      .post('/api/auth/login')
      .send({ email: 'admin@rodic.in', password: SEED_PASSWORDS.ADMIN });

    const adminOk = await adminAgent.get('/api/auth/admin-check');
    expect(adminOk.status).toBe(200);
  });

  it('enforces unique index on escalations (grievanceId + fromLevel) and atomic counter', async () => {
    const now = await clock.now();
    const grievanceId = new mongoose.Types.ObjectId();
    const officer1 = new mongoose.Types.ObjectId();
    const officer2 = new mongoose.Types.ObjectId();

    await EscalationModel.create({
      grievanceId,
      fromLevel: 1,
      toLevel: 2,
      fromOfficerId: officer1,
      toOfficerId: officer2,
      reason: 'ack_overdue',
      previousDeadline: now,
      newDeadline: now,
      escalatedAt: now,
    });

    await expect(
      EscalationModel.create({
        grievanceId,
        fromLevel: 1,
        toLevel: 2,
        fromOfficerId: officer1,
        toOfficerId: officer2,
        reason: 'resolve_overdue',
        previousDeadline: now,
        newDeadline: now,
        escalatedAt: now,
      }),
    ).rejects.toThrow(/E11000/);

    const num1 = await nextGrievanceNumber(2026);
    const num2 = await nextGrievanceNumber(2026);
    expect(num1).toBe('GRV-2026-0001');
    expect(num2).toBe('GRV-2026-0002');
  });

  it('prevents updates and deletes on append-only auditLog', async () => {
    const now = await clock.now();
    const entry = await auditService.record({
      actor: { id: null, name: 'System', role: 'admin' },
      action: 'CREATE',
      entity: 'Grievance',
      entityId: 'test-id',
      field: 'status',
      oldValue: null,
      newValue: 'Submitted',
      businessTime: now,
      isInternal: false,
    });

    await expect(
      AuditLogModel.updateOne({ _id: entry._id }, { $set: { newValue: 'Tampered' } }),
    ).rejects.toThrow(/append-only/);

    await expect(AuditLogModel.deleteOne({ _id: entry._id })).rejects.toThrow(/append-only/);
  });
});
