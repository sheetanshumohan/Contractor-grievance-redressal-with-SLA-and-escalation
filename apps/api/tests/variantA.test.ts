import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { SLA_CONFIG } from '../src/config/sla.js';
import { connectDb, disconnectDb } from '../src/db/connection.js';
import { SEED_PASSWORDS, seedDatabase } from '../src/db/seed.js';
import { addWorkingDays, effectiveStartDate } from '../src/lib/workingCalendar.js';
import {
  AuditLogModel,
  CounterModel,
  EscalationModel,
  GrievanceMessageModel,
  GrievanceModel,
  HolidayModel,
  NotificationOutboxModel,
} from '../src/models/index.js';
import { clock } from '../src/services/clock.js';
import { runEscalationSweep } from '../src/services/escalationService.js';

describe('Variant A: amount > Rs 25 lakh starts at Level 2', () => {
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
    await Promise.all([
      GrievanceModel.deleteMany({}),
      GrievanceMessageModel.deleteMany({}),
      EscalationModel.deleteMany({}),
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

  it('keeps exactly 25 lakh (2,500,000) and no-amount grievances at Level 1 with 7-working-day deadline', async () => {
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);

    const holidayDocs = await HolidayModel.find({}, { date: 1 }).lean();
    const holidays = new Set(holidayDocs.map((h) => h.date));
    const expected7Wd = addWorkingDays(
      effectiveStartDate(await clock.now(), holidays),
      SLA_CONFIG.L1_RESOLVE_WORKING_DAYS,
      holidays,
    ).toISOString();

    const exactRes = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Exactly 25 lakh claim',
      description: 'Amount equals 2,500,000 INR',
      amount: 2_500_000,
    });
    expect(exactRes.status).toBe(201);
    expect(exactRes.body.grievance.currentLevel).toBe(1);
    expect(exactRes.body.grievance.originalDeadline).toBe(expected7Wd);

    const noAmountRes = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'other',
      subject: 'No amount claim',
      description: 'Amount omitted',
    });
    expect(noAmountRes.status).toBe(201);
    expect(noAmountRes.body.grievance.currentLevel).toBe(1);
    expect(noAmountRes.body.grievance.originalDeadline).toBe(expected7Wd);
  });

  it('starts 25 lakh + 1 rupee (2,500,001) at Level 2 with 5-WD deadline, L2 ack, full snapshot, and audit reason', async () => {
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const l2 = await loginAs(app, 'l2.north@rodic.in', SEED_PASSWORDS.OFFICER);

    const holidayDocs = await HolidayModel.find({}, { date: 1 }).lean();
    const holidays = new Set(holidayDocs.map((h) => h.date));
    const expected5Wd = addWorkingDays(
      effectiveStartDate(await clock.now(), holidays),
      SLA_CONFIG.L2_RESOLVE_WORKING_DAYS,
      holidays,
    ).toISOString();

    const res = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'High value 25 lakh + 1 claim',
      description: 'Amount is 2,500,001 INR',
      amount: 2_500_001,
    });

    expect(res.status).toBe(201);
    const g = res.body.grievance;
    expect(g.currentLevel).toBe(2);
    expect(g.originalDeadline).toBe(expected5Wd);
    expect(g.currentDeadline).toBe(expected5Wd);
    expect(g.assignedOfficers.l1).toBeTruthy();
    expect(g.assignedOfficers.l2).toBeTruthy();
    expect(g.assignedOfficers.l3).toBeTruthy();

    // Audit entry records "started at Level 2: amount over threshold"
    const auditEntries = await AuditLogModel.find({ entityId: g.id }).sort({ seq: 1 }).lean();
    expect(
      auditEntries.some((e) => e.newValue === 'started at Level 2: amount over threshold'),
    ).toBe(true);

    // Level 2 officer can acknowledge
    const ackRes = await l2.post(`/api/grievances/${g.id}/acknowledge`);
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.grievance.status).toBe('Acknowledged');
    expect(ackRes.body.grievance.currentLevel).toBe(2);
  });

  it('escalates from Level 2 only (L2 and L3 rows, no L1 row) to Breached', async () => {
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);

    const res = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'High value escalation test',
      description: 'Starts at Level 2 and escalates',
      amount: 3_000_000,
    });
    const gId = res.body.grievance.id as string;

    // Jump 30 days so L2 and L3 both expire
    await clock.jump(30 * 24 * 60 * 60 * 1000);
    const sweep = await runEscalationSweep();
    expect(sweep.escalations).toBe(1); // L2 -> L3
    expect(sweep.breaches).toBe(1); // L3 -> Breached

    const escRows = await EscalationModel.find({ grievanceId: gId }).sort({ fromLevel: 1 }).lean();
    expect(escRows.map((e) => `${e.fromLevel}->${e.toLevel}`)).toEqual(['2->3', '3->null']);
    expect(escRows.some((e) => e.fromLevel === 1)).toBe(false);

    const finalDoc = await GrievanceModel.findById(gId).lean();
    expect(finalDoc?.status).toBe('Breached');
    expect(finalDoc?.breached).toBe(true);
  });
});
