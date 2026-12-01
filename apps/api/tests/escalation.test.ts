import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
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

describe('automatic escalation, concurrency, auto-close, and /api/admin/clock', () => {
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
    process.env.DEV_MODE = 'true';
    resetEnvCache();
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

  async function createSubmittedGrievanceAt(isoTime: string) {
    await clock.setFixed(isoTime);
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const res = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Escalation test grievance',
      description: 'Testing automatic SLA escalation',
    });
    expect(res.status).toBe(201);
    return { app, contractor, grievance: res.body.grievance };
  }

  it('does not escalate before deadline, escalates once at deadline, and creates no duplicates on restart', async () => {
    const { grievance } = await createSubmittedGrievanceAt('2026-12-01T10:00:00+05:30');
    const l1Deadline = new Date(grievance.currentDeadline);

    // 1 second before deadline -> no escalation
    await clock.setFixed(l1Deadline.getTime() - 1000);
    const before = await runEscalationSweep();
    expect(before.escalations).toBe(0);
    expect(await EscalationModel.countDocuments({ grievanceId: grievance.id })).toBe(0);

    // Exactly at deadline -> escalates L1 -> L2 with +5 working days
    await clock.setFixed(l1Deadline.getTime());
    const atDeadline = await runEscalationSweep();
    expect(atDeadline.escalations).toBe(1);

    const updated = await GrievanceModel.findById(grievance.id).lean();
    expect(updated?.currentLevel).toBe(2);
    expect(updated?.breached).toBe(false);

    const holidayDocs = await HolidayModel.find({}, { date: 1 }).lean();
    const holidays = new Set(holidayDocs.map((h) => h.date));
    const expectedL2Deadline = addWorkingDays(l1Deadline, 5, holidays);
    expect(updated?.currentDeadline.toISOString()).toBe(expectedL2Deadline.toISOString());

    // Simulated restart: running sweep again creates zero duplicates
    const afterRestart = await runEscalationSweep();
    expect(afterRestart.escalations).toBe(0);
    expect(await EscalationModel.countDocuments({ grievanceId: grievance.id })).toBe(1);
  });

  it('does not escalate while Awaiting contractor', async () => {
    const { app, grievance } = await createSubmittedGrievanceAt('2026-12-01T10:00:00+05:30');
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    await l1.post(`/api/grievances/${grievance.id}/acknowledge`);
    await l1.post(`/api/grievances/${grievance.id}/start-review`);
    await l1
      .post(`/api/grievances/${grievance.id}/request-info`)
      .send({ message: 'Waiting for contractor' });

    // Jump 30 days past deadline while Awaiting contractor
    await clock.jump(30 * 24 * 60 * 60 * 1000);
    const sweep = await runEscalationSweep();
    expect(sweep.escalations).toBe(0);
    expect(sweep.breaches).toBe(0);

    const doc = await GrievanceModel.findById(grievance.id).lean();
    expect(doc?.status).toBe('Awaiting contractor');
    expect(doc?.currentLevel).toBe(1);
  });

  it('escalates through all three levels once each on a big clock jump and marks Breached after L3', async () => {
    const { grievance } = await createSubmittedGrievanceAt('2026-12-01T10:00:00+05:30');

    // Jump 45 days into the future (exceeds L1 7d + L2 5d + L3 5d)
    await clock.jump(45 * 24 * 60 * 60 * 1000);
    const sweep = await runEscalationSweep();
    expect(sweep.escalations).toBe(2); // L1->L2, L2->L3
    expect(sweep.breaches).toBe(1); // L3->Breached

    const escRows = await EscalationModel.find({ grievanceId: grievance.id })
      .sort({ fromLevel: 1 })
      .lean();
    expect(escRows).toHaveLength(3);
    expect(escRows.map((e) => `${e.fromLevel}->${e.toLevel}`)).toEqual(['1->2', '2->3', '3->null']);

    // Verify sequential deadlines
    expect(escRows[1]!.previousDeadline.getTime()).toBe(escRows[0]!.newDeadline!.getTime());
    expect(escRows[2]!.previousDeadline.getTime()).toBe(escRows[1]!.newDeadline!.getTime());
    expect(escRows[2]!.newDeadline).toBeNull();

    const finalDoc = await GrievanceModel.findById(grievance.id).lean();
    expect(finalDoc?.status).toBe('Breached');
    expect(finalDoc?.breached).toBe(true);
    expect(finalDoc?.currentLevel).toBe(3);

    // Subsequent sweep does nothing
    const secondSweep = await runEscalationSweep();
    expect(secondSweep).toEqual({ escalations: 0, breaches: 0, autoClosed: 0 });
  });

  it('handles 5 concurrent sweeps via Promise.all with exactly one escalation', async () => {
    const { grievance } = await createSubmittedGrievanceAt('2026-12-01T10:00:00+05:30');
    const l1Deadline = new Date(grievance.currentDeadline);
    await clock.setFixed(l1Deadline.getTime() + 60_000);

    const results = await Promise.all([
      runEscalationSweep(),
      runEscalationSweep(),
      runEscalationSweep(),
      runEscalationSweep(),
      runEscalationSweep(),
    ]);

    const totalEscalations = results.reduce((sum, r) => sum + r.escalations, 0);
    expect(totalEscalations).toBe(1);
    expect(await EscalationModel.countDocuments({ grievanceId: grievance.id, fromLevel: 1 })).toBe(
      1,
    );
  });

  it('auto-closes Resolved grievances after 10 working days with no contractor reply', async () => {
    const { app, grievance } = await createSubmittedGrievanceAt('2026-12-01T10:00:00+05:30');
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    await l1.post(`/api/grievances/${grievance.id}/acknowledge`);
    await l1.post(`/api/grievances/${grievance.id}/start-review`);
    const resolvedRes = await l1
      .post(`/api/grievances/${grievance.id}/resolve`)
      .send({ reply: 'Resolved, please confirm' });
    expect(resolvedRes.status).toBe(200);

    const resolvedAt = new Date(resolvedRes.body.grievance.resolvedAt);
    const holidayDocs = await HolidayModel.find({}, { date: 1 }).lean();
    const holidays = new Set(holidayDocs.map((h) => h.date));
    const autoCloseAt = addWorkingDays(effectiveStartDate(resolvedAt, holidays), 10, holidays);

    // Before 10 working days -> stays Resolved
    await clock.setFixed(autoCloseAt.getTime() - 1000);
    expect((await runEscalationSweep()).autoClosed).toBe(0);
    expect((await GrievanceModel.findById(grievance.id).lean())?.status).toBe('Resolved');

    // At 10 working days -> auto-closes to Closed
    await clock.setFixed(autoCloseAt.getTime());
    expect((await runEscalationSweep()).autoClosed).toBe(1);
    expect((await GrievanceModel.findById(grievance.id).lean())?.status).toBe('Closed');

    // Idempotent on repeat sweep
    expect((await runEscalationSweep()).autoClosed).toBe(0);
  });

  it('gates /api/admin/clock behind DEV_MODE=true and admin role', async () => {
    const appDev = createApp();
    const admin = await loginAs(appDev, 'admin@rodic.in', SEED_PASSWORDS.ADMIN);
    const contractor = await loginAs(appDev, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);

    // Non-admin blocked
    expect((await contractor.get('/api/admin/clock')).status).toBe(403);

    // Admin can set, jump by days/hours, and reset
    const setRes = await admin
      .post('/api/admin/clock/set')
      .send({ date: '2026-12-04T17:00:00+05:30' });
    expect(setRes.status).toBe(200);

    const jumpRes = await admin.post('/api/admin/clock/jump').send({ days: 2, hours: 3 });
    expect(jumpRes.status).toBe(200);
    expect(jumpRes.body.now).toBe(new Date('2026-12-06T20:00:00+05:30').toISOString());

    const resetRes = await admin.post('/api/admin/clock/reset');
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.mode).toBe('real');

    // When DEV_MODE=false, /api/admin/clock returns 404
    process.env.DEV_MODE = 'false';
    resetEnvCache();
    const appProd = createApp();
    const adminProd = await loginAs(appProd, 'admin@rodic.in', SEED_PASSWORDS.ADMIN);
    expect((await adminProd.get('/api/admin/clock')).status).toBe(404);
  });

  it('tracks ackOverdue before/after ackDeadline, clears on acknowledge, and does not escalate on missed ack alone', async () => {
    const { app, contractor, grievance } = await createSubmittedGrievanceAt(
      '2026-12-01T10:00:00+05:30',
    );
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);
    const ackDeadline = new Date(grievance.ackDeadline);

    // 1. Before ackDeadline -> ackOverdue is false
    expect(grievance.ackOverdue).toBe(false);
    await clock.setFixed(ackDeadline.getTime() - 1000);
    const beforeAckRes = await l1.get(`/api/grievances/${grievance.id}`);
    expect(beforeAckRes.status).toBe(200);
    expect(beforeAckRes.body.grievance.ackOverdue).toBe(false);

    // 2. After ackDeadline -> ackOverdue is true on detail and list
    await clock.setFixed(ackDeadline.getTime() + 1000);
    const afterAckRes = await l1.get(`/api/grievances/${grievance.id}`);
    expect(afterAckRes.status).toBe(200);
    expect(afterAckRes.body.grievance.ackOverdue).toBe(true);

    const listRes = await l1.get('/api/grievances');
    expect(listRes.status).toBe(200);
    expect(listRes.body.grievances[0].ackOverdue).toBe(true);

    // 4. Escalation timing is unchanged: missed ack alone does not escalate
    const sweepAfterAck = await runEscalationSweep();
    expect(sweepAfterAck.escalations).toBe(0);
    const stillL1 = await GrievanceModel.findById(grievance.id).lean();
    expect(stillL1?.currentLevel).toBe(1);
    expect(stillL1?.status).toBe('Submitted');

    // 3. Once Acknowledged, ackOverdue becomes false
    const ackedRes = await l1.post(`/api/grievances/${grievance.id}/acknowledge`);
    expect(ackedRes.status).toBe(200);
    expect(ackedRes.body.grievance.status).toBe('Acknowledged');
    expect(ackedRes.body.grievance.ackOverdue).toBe(false);

    const detailAfterAck = await contractor.get(`/api/grievances/${grievance.id}`);
    expect(detailAfterAck.status).toBe(200);
    expect(detailAfterAck.body.grievance.ackOverdue).toBe(false);
  });
});
