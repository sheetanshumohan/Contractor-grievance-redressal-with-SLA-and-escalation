import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/db/connection.js';
import { SEED_PASSWORDS, seedDatabase } from '../src/db/seed.js';
import { assertTransitionAllowed, type TransitionActorRole } from '../src/lib/stateMachine.js';
import { addWorkingDays, effectiveStartDate } from '../src/lib/workingCalendar.js';
import {
  AuditLogModel,
  CompanyModel,
  CounterModel,
  GrievanceModel,
  PackageModel,
  UserModel,
  type GrievanceStatus,
} from '../src/models/index.js';
import { auditService } from '../src/services/auditService.js';
import { clock } from '../src/services/clock.js';
import { transitionGrievanceStatus } from '../src/services/grievanceStateService.js';

describe('state machine & hash-chained audit trail', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'test-secret-for-vitest-123456';
    resetEnvCache();

    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDb(replSet.getUri());
    await seedDatabase();
  });

  afterEach(async () => {
    await GrievanceModel.deleteMany({});
    await AuditLogModel.collection.deleteMany({});
    await CounterModel.deleteMany({ _id: 'audit-log-seq' });
    await clock.reset();
  });

  afterAll(async () => {
    await disconnectDb();
    await replSet.stop();
  });

  async function createSampleGrievance(
    status: GrievanceStatus = 'Submitted',
    level: 1 | 2 | 3 = 1,
  ) {
    const now = await clock.now();
    const company = await CompanyModel.findOne({ code: 'APEX' }).lean();
    const pkg = await PackageModel.findOne({ code: 'PKG-1' }).lean();
    const contractor = await UserModel.findOne({ email: 'contractor1@apex.in' }).lean();
    const l1 = await UserModel.findOne({ email: 'l1.pkg1@rodic.in' }).lean();
    const l2 = await UserModel.findOne({ email: 'l2.north@rodic.in' }).lean();
    const l3 = await UserModel.findOne({ email: 'l3.hq1@rodic.in' }).lean();

    const startDay = effectiveStartDate(now);
    const ackDeadline = addWorkingDays(startDay, 2);
    const resolveDeadline = addWorkingDays(startDay, 7);

    return GrievanceModel.create({
      number: `GRV-2026-${String(Math.floor(Math.random() * 9000) + 1000)}`,
      companyId: company!._id,
      packageId: pkg!._id,
      createdBy: contractor!._id,
      category: 'payment delay',
      subject: 'Test grievance',
      description: 'Test description',
      status,
      currentLevel: level,
      assignedOfficers: { l1: l1!._id, l2: l2!._id, l3: l3!._id },
      ackDeadline,
      acknowledgedAt: status === 'Submitted' ? null : now,
      originalDeadline: resolveDeadline,
      currentDeadline: resolveDeadline,
      pausedAt: status === 'Awaiting contractor' ? now : null,
      resolvedAt: status === 'Resolved' ? now : null,
      createdAt: now,
      updatedAt: now,
    });
  }

  it('executes every allowed transition and records a hash-chained audit entry in the same transaction', async () => {
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const contractor = await UserModel.findOne({ email: 'contractor1@apex.in' }).lean();
    const l1 = await UserModel.findOne({ email: 'l1.pkg1@rodic.in' }).lean();

    const cActor = {
      id: contractor!._id.toString(),
      name: contractor!.name,
      role: contractor!.role,
    };
    const l1Actor = { id: l1!._id.toString(), name: l1!.name, role: l1!.role };

    const g1 = await createSampleGrievance('Submitted');
    const id1 = g1._id.toString();

    await transitionGrievanceStatus({ grievanceId: id1, toStatus: 'Acknowledged', actor: l1Actor });
    await transitionGrievanceStatus({ grievanceId: id1, toStatus: 'Under review', actor: l1Actor });
    await transitionGrievanceStatus({
      grievanceId: id1,
      toStatus: 'Awaiting contractor',
      actor: l1Actor,
    });
    await clock.jump(2 * 24 * 60 * 60 * 1000);
    await transitionGrievanceStatus({ grievanceId: id1, toStatus: 'Under review', actor: cActor });
    await transitionGrievanceStatus({ grievanceId: id1, toStatus: 'Resolved', actor: l1Actor });
    await transitionGrievanceStatus({ grievanceId: id1, toStatus: 'Reopened', actor: cActor });
    await transitionGrievanceStatus({
      grievanceId: id1,
      toStatus: 'Awaiting contractor',
      actor: l1Actor,
    });
    await transitionGrievanceStatus({ grievanceId: id1, toStatus: 'Under review', actor: cActor });
    await transitionGrievanceStatus({ grievanceId: id1, toStatus: 'Resolved', actor: l1Actor });
    const closed = await transitionGrievanceStatus({
      grievanceId: id1,
      toStatus: 'Closed',
      actor: cActor,
    });

    expect(closed.status).toBe('Closed');
    expect(closed.reopenCount).toBe(1);
    expect(closed.closedAt).not.toBeNull();

    // Also test Reopened -> Under review and Reopened -> Resolved
    const g2 = await createSampleGrievance('Reopened');
    const id2 = g2._id.toString();
    await transitionGrievanceStatus({ grievanceId: id2, toStatus: 'Under review', actor: l1Actor });
    const g3 = await createSampleGrievance('Reopened');
    await transitionGrievanceStatus({
      grievanceId: g3._id.toString(),
      toStatus: 'Resolved',
      actor: l1Actor,
    });

    const auditEntries = await AuditLogModel.find({ entityId: id1 }).sort({ seq: 1 }).lean();
    expect(auditEntries).toHaveLength(10);
    expect(auditEntries.map((e) => `${e.oldValue}->${e.newValue}`)).toEqual([
      'Submitted->Acknowledged',
      'Acknowledged->Under review',
      'Under review->Awaiting contractor',
      'Awaiting contractor->Under review',
      'Under review->Resolved',
      'Resolved->Reopened',
      'Reopened->Awaiting contractor',
      'Awaiting contractor->Under review',
      'Under review->Resolved',
      'Resolved->Closed',
    ]);

    const verification = await auditService.verifyChain();
    expect(verification.valid).toBe(true);
    expect(verification.totalEntries).toBe(12);
  });

  it('rejects forbidden transitions (table)', async () => {
    const forbiddenCases: Array<[GrievanceStatus, GrievanceStatus, TransitionActorRole]> = [
      ['Submitted', 'Under review', 'l1_officer'],
      ['Submitted', 'Resolved', 'l1_officer'],
      ['Submitted', 'Closed', 'contractor'],
      ['Acknowledged', 'Resolved', 'l1_officer'],
      ['Acknowledged', 'Awaiting contractor', 'l1_officer'],
      ['Under review', 'Closed', 'contractor'],
      ['Awaiting contractor', 'Resolved', 'l1_officer'],
      ['Resolved', 'Under review', 'l1_officer'],
      ['Closed', 'Reopened', 'contractor'],
      ['Closed', 'Under review', 'l1_officer'],
    ];

    for (const [from, to, role] of forbiddenCases) {
      expect(() => assertTransitionAllowed(from, to, role)).toThrow(/Invalid status transition/);
    }

    const g = await createSampleGrievance('Submitted');
    const l1 = await UserModel.findOne({ email: 'l1.pkg1@rodic.in' }).lean();
    await expect(
      transitionGrievanceStatus({
        grievanceId: g._id.toString(),
        toStatus: 'Resolved',
        actor: { id: l1!._id.toString(), name: l1!.name, role: l1!.role },
      }),
    ).rejects.toThrow(/Invalid status transition/);
    expect(await AuditLogModel.countDocuments()).toBe(0);
  });

  it('rejects wrong roles for valid transitions (table)', async () => {
    const wrongRoleCases: Array<[GrievanceStatus, GrievanceStatus, TransitionActorRole]> = [
      ['Submitted', 'Acknowledged', 'contractor'],
      ['Submitted', 'Acknowledged', 'admin'],
      ['Acknowledged', 'Under review', 'contractor'],
      ['Under review', 'Awaiting contractor', 'contractor'],
      ['Awaiting contractor', 'Under review', 'l1_officer'],
      ['Awaiting contractor', 'Under review', 'admin'],
      ['Under review', 'Resolved', 'contractor'],
      ['Resolved', 'Closed', 'l1_officer'],
      ['Resolved', 'Reopened', 'l1_officer'],
      ['Resolved', 'Reopened', 'admin'],
    ];

    for (const [from, to, role] of wrongRoleCases) {
      expect(() => assertTransitionAllowed(from, to, role)).toThrow(/not allowed to transition/);
    }
  });

  it('blocks Reopened after 10 days from resolution and preserves level + sets fresh deadline within 10 days', async () => {
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const contractor = await UserModel.findOne({ email: 'contractor1@apex.in' }).lean();
    const cActor = {
      id: contractor!._id.toString(),
      name: contractor!.name,
      role: contractor!.role,
    };

    const gExpired = await createSampleGrievance('Resolved', 2);
    await clock.jump(11 * 24 * 60 * 60 * 1000);
    await expect(
      transitionGrievanceStatus({
        grievanceId: gExpired._id.toString(),
        toStatus: 'Reopened',
        actor: cActor,
      }),
    ).rejects.toThrow(/Reopen window/);

    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const gValid = await createSampleGrievance('Resolved', 2);
    await clock.jump(5 * 24 * 60 * 60 * 1000);
    const reopened = await transitionGrievanceStatus({
      grievanceId: gValid._id.toString(),
      toStatus: 'Reopened',
      actor: cActor,
    });
    expect(reopened.status).toBe('Reopened');
    expect(reopened.currentLevel).toBe(2);
    expect(reopened.reopenCount).toBe(1);
    expect(reopened.resolvedAt).toBeNull();
  });

  it('cannot edit or delete audit entries via any API and admin verify endpoint detects tampering', async () => {
    const app = createApp();
    const contractor = await UserModel.findOne({ email: 'contractor1@apex.in' }).lean();
    const l1 = await UserModel.findOne({ email: 'l1.pkg1@rodic.in' }).lean();

    const g = await createSampleGrievance('Submitted');
    const updated = await transitionGrievanceStatus({
      grievanceId: g._id.toString(),
      toStatus: 'Acknowledged',
      actor: { id: l1!._id.toString(), name: l1!.name, role: l1!.role },
    });

    const entry = await AuditLogModel.findOne({ entityId: updated._id.toString() }).lean();
    expect(entry).not.toBeNull();

    const adminAgent = request.agent(app);
    await adminAgent
      .post('/api/auth/login')
      .send({ email: 'admin@rodic.in', password: SEED_PASSWORDS.ADMIN });

    // No edit or delete endpoints exist
    const patchRes = await adminAgent
      .patch(`/api/admin/audit/${entry!._id.toString()}`)
      .send({ newValue: 'Tampered' });
    expect(patchRes.status).toBe(404);

    const deleteRes = await adminAgent.delete(`/api/admin/audit/${entry!._id.toString()}`);
    expect(deleteRes.status).toBe(404);

    // Non-admin cannot call verify
    const contractorAgent = request.agent(app);
    await contractorAgent
      .post('/api/auth/login')
      .send({ email: contractor!.email, password: SEED_PASSWORDS.CONTRACTOR });
    const forbiddenVerify = await contractorAgent.get('/api/admin/audit/verify');
    expect(forbiddenVerify.status).toBe(403);

    // Admin verify passes when intact
    const okVerify = await adminAgent.get('/api/admin/audit/verify');
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.valid).toBe(true);

    // Tamper directly in MongoDB collection -> verify detects it!
    await mongoose.connection
      .collection('auditLog')
      .updateOne({ _id: entry!._id }, { $set: { newValue: 'Tampered' } });

    const tamperedVerify = await adminAgent.get('/api/admin/audit/verify');
    expect(tamperedVerify.status).toBe(409);
    expect(tamperedVerify.body.valid).toBe(false);
    expect(tamperedVerify.body.brokenAtSeq).toBe(entry!.seq);
    expect(tamperedVerify.body.reason).toMatch(/tampered/i);
  });
});
