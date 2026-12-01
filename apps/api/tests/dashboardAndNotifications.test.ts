import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/db/connection.js';
import { SEED_PASSWORDS, seedDatabase } from '../src/db/seed.js';
import {
  AuditLogModel,
  CounterModel,
  EscalationModel,
  GrievanceMessageModel,
  GrievanceModel,
  InternalNoteModel,
  NotificationOutboxModel,
  UserModel,
} from '../src/models/index.js';
import { clock } from '../src/services/clock.js';
import { runEscalationSweep } from '../src/services/escalationService.js';

describe('notifications outbox and dashboard aggregations', () => {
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
      InternalNoteModel.deleteMany({}),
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

  it('writes email and in_app outbox rows for each event/recipient, tracks unread count, and excludes internal notes', async () => {
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    const cUser = await UserModel.findOne({ email: 'contractor1@apex.in' }).lean();
    const l1User = await UserModel.findOne({ email: 'l1.pkg1@rodic.in' }).lean();
    const l2User = await UserModel.findOne({ email: 'l2.north@rodic.in' }).lean();

    // 1. Submit -> contractor + L1 each get email & in_app
    const gRes = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Outbox test',
      description: 'Testing notifications',
    });
    const gId = gRes.body.grievance.id as string;

    expect(
      await NotificationOutboxModel.countDocuments({
        grievanceId: gId,
        recipientId: cUser!._id,
        eventType: 'GRIEVANCE_SUBMITTED',
      }),
    ).toBe(2);
    expect(
      await NotificationOutboxModel.countDocuments({
        grievanceId: gId,
        recipientId: l1User!._id,
        eventType: 'GRIEVANCE_SUBMITTED',
      }),
    ).toBe(2);

    // 2. Acknowledge, Request Info, Internal Note (no contractor notification), Reply
    await l1.post(`/api/grievances/${gId}/acknowledge`);
    await l1.post(`/api/grievances/${gId}/start-review`);
    await l1.post(`/api/grievances/${gId}/request-info`).send({ message: 'Provide bill copy' });
    await l1
      .post(`/api/grievances/${gId}/internal-notes`)
      .send({ body: 'PRIVATE_NOTE_NEVER_IN_NOTIFICATIONS' });
    await contractor.post(`/api/grievances/${gId}/reply`).send({ message: 'Bill copy attached' });

    // 3. Escalation -> contractor, L1 (from), L2 (to) each get email & in_app
    await clock.jump(10 * 24 * 60 * 60 * 1000);
    await runEscalationSweep();

    for (const recipient of [cUser!, l1User!, l2User!]) {
      const channels = await NotificationOutboxModel.find({
        grievanceId: gId,
        recipientId: recipient._id,
        eventType: 'GRIEVANCE_ESCALATED',
      }).lean();
      expect(channels.map((c) => c.channel).sort()).toEqual(['email', 'in_app']);
    }

    // Unread count & mark read for contractor
    const unreadBefore = await contractor.get('/api/notifications/unread-count');
    expect(unreadBefore.status).toBe(200);
    expect(unreadBefore.body.unreadCount).toBeGreaterThanOrEqual(4);

    const listRes = await contractor.get('/api/notifications?channel=in_app');
    expect(listRes.status).toBe(200);
    expect(JSON.stringify(listRes.body)).not.toContain('PRIVATE_NOTE_NEVER_IN_NOTIFICATIONS');

    const firstId = listRes.body.notifications[0].id as string;
    expect((await contractor.post(`/api/notifications/${firstId}/read`)).status).toBe(200);

    const unreadAfter = await contractor.get('/api/notifications/unread-count');
    expect(unreadAfter.body.unreadCount).toBe(unreadBefore.body.unreadCount - 1);

    expect((await contractor.post('/api/notifications/read-all')).status).toBe(200);
    expect((await contractor.get('/api/notifications/unread-count')).body.unreadCount).toBe(0);
  });

  it('computes working-day ageing buckets, breach rate per officer, and average resolution time', async () => {
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);
    const admin = await loginAs(app, 'admin@rodic.in', SEED_PASSWORDS.ADMIN);

    // Create 4 open grievances at staggered dates so on 2026-12-30 they fall in 0-7, 8-15, 16-30, 30+
    // Using dates cleanly:
    // 1. 2026-11-10 -> ~39 WD before 2026-12-30 (30+)
    await clock.setFixed('2026-11-10T10:00:00+05:30');
    const gOldest = (
      await contractor.post('/api/grievances').send({
        packageCode: 'PKG-1',
        category: 'payment delay',
        subject: 'Oldest 30+ WD',
        description: 'Bucket 30+',
      })
    ).body.grievance;

    // 2. 2026-12-01 -> ~23 WD before 2026-12-30 (16-30)
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'utility shifting',
      subject: 'Bucket 16-30',
      description: 'Bucket 16-30',
    });

    // 3. 2026-12-15 -> ~12 WD before 2026-12-30 (8-15)
    await clock.setFixed('2026-12-15T10:00:00+05:30');
    await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'other',
      subject: 'Bucket 8-15',
      description: 'Bucket 8-15',
    });

    // 4. 2026-12-26 -> ~3 WD before 2026-12-30 (0-7)
    await clock.setFixed('2026-12-26T10:00:00+05:30');
    await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'other',
      subject: 'Bucket 0-7',
      description: 'Bucket 0-7',
    });

    // 5. Create and resolve one grievance in 2 working days (2026-12-01 -> 2026-12-03)
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const gResolvable = (
      await contractor.post('/api/grievances').send({
        packageCode: 'PKG-1',
        category: 'drawing approval delay',
        subject: 'Fast resolve',
        description: 'Resolved in 2 WD',
      })
    ).body.grievance;
    await l1.post(`/api/grievances/${gResolvable.id}/acknowledge`);
    await l1.post(`/api/grievances/${gResolvable.id}/start-review`);
    await clock.setFixed('2026-12-03T15:00:00+05:30');
    await l1.post(`/api/grievances/${gResolvable.id}/resolve`).send({ reply: 'Approved' });

    // Escalate ONLY gOldest past L1 (run sweep at 2026-11-25 so gOldest escalates L1->L2)
    await clock.setFixed('2026-11-25T10:00:00+05:30');
    await runEscalationSweep();

    // Now set fixed clock to 2026-12-30 and check dashboard!
    await clock.setFixed('2026-12-30T10:00:00+05:30');
    const dashRes = await admin.get('/api/dashboard');
    expect(dashRes.status).toBe(200);

    expect(dashRes.body.openByLevel.totalOpen).toBe(4);
    expect(dashRes.body.ageingBuckets).toEqual({
      '0-7': 1,
      '8-15': 1,
      '16-30': 1,
      '30+': 1,
    });
    expect(dashRes.body.averageResolutionTime).toEqual({
      resolvedCount: 1,
      averageWorkingDays: 2,
    });

    const l1Stats = dashRes.body.breachRatePerOfficer.find(
      (o: { email: string }) => o.email === 'l1.pkg1@rodic.in',
    );
    expect(l1Stats).toBeDefined();
    expect(l1Stats.totalHandled).toBe(5);
    expect(l1Stats.breaches).toBe(1); // gOldest escalated from l1.pkg1
    expect(l1Stats.breachRate).toBe(20);
    expect(gOldest.id).toBeDefined();
  });

  it('refuses contractor access on /api/dashboard and scopes officers to their own assignments', async () => {
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const l1Pkg1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);
    const l1Pkg2 = await loginAs(app, 'l1.pkg2@rodic.in', SEED_PASSWORDS.OFFICER);

    expect((await contractor.get('/api/dashboard')).status).toBe(403);
    expect((await contractor.get('/api/dashboard/summary')).status).toBe(403);

    await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Pkg 1 only',
      description: 'Assigned to l1.pkg1',
    });

    const pkg1Dash = await l1Pkg1.get('/api/dashboard');
    expect(pkg1Dash.status).toBe(200);
    expect(pkg1Dash.body.openByLevel.level1).toBe(1);

    const pkg2Dash = await l1Pkg2.get('/api/dashboard');
    expect(pkg2Dash.status).toBe(200);
    expect(pkg2Dash.body.openByLevel.totalOpen).toBe(0);
  });

  it('counts overdue acknowledgements per officer on /api/dashboard', async () => {
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const l1Pkg1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    const g1 = (
      await contractor.post('/api/grievances').send({
        packageCode: 'PKG-1',
        category: 'payment delay',
        subject: 'Ack overdue 1',
        description: 'Testing dashboard ackOverdue',
      })
    ).body.grievance;

    // Before ackDeadline -> 0 overdue
    const beforeDash = await l1Pkg1.get('/api/dashboard');
    expect(beforeDash.status).toBe(200);
    expect(beforeDash.body.ackOverdueCount).toBe(0);
    expect(beforeDash.body.breachRatePerOfficer[0].ackOverdue).toBe(0);

    // Jump past ackDeadline (2 WD) -> 1 overdue
    await clock.setFixed(new Date(g1.ackDeadline).getTime() + 1000);
    const afterDash = await l1Pkg1.get('/api/dashboard');
    expect(afterDash.status).toBe(200);
    expect(afterDash.body.ackOverdueCount).toBe(1);
    expect(afterDash.body.breachRatePerOfficer[0].ackOverdue).toBe(1);

    // Acknowledge -> back to 0 overdue
    await l1Pkg1.post(`/api/grievances/${g1.id}/acknowledge`);
    const clearedDash = await l1Pkg1.get('/api/dashboard');
    expect(clearedDash.status).toBe(200);
    expect(clearedDash.body.ackOverdueCount).toBe(0);
    expect(clearedDash.body.breachRatePerOfficer[0].ackOverdue).toBe(0);
  });
});
