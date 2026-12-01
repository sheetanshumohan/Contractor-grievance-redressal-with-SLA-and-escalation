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
  HolidayModel,
  InternalNoteModel,
  NotificationOutboxModel,
  RoutingRuleModel,
  UserModel,
} from '../src/models/index.js';
import { clock } from '../src/services/clock.js';

describe('grievances, routing snapshots, duplicate detection, access control, and attachments', () => {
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
      AttachmentModel.deleteMany({}),
      NotificationOutboxModel.deleteMany({}),
      AuditLogModel.collection.deleteMany({}),
      CounterModel.deleteMany({}),
    ]);
    await HolidayModel.deleteOne({ date: '2026-12-07' });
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

  it('computes deadlines accurately for Friday 17:00, Friday 18:01, and before a holiday', async () => {
    const now = await clock.now();
    await HolidayModel.create({
      date: '2026-12-07',
      name: 'Test Holiday',
      year: 2026,
      createdAt: now,
    });

    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);

    // 1. Friday 4 Dec 2026 17:00 IST with Monday 7 Dec holiday
    await clock.setFixed('2026-12-04T17:00:00+05:30');
    const res1 = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'IPC 14 unpaid bill',
      description: 'Running bill IPC 14 pending for 60 days',
      amount: 1500000,
      reference: 'IPC-14',
    });

    expect(res1.status).toBe(201);
    expect(res1.body.grievance.number).toBe('GRV-2026-0001');
    expect(res1.body.grievance.ackDeadline).toBe(
      new Date('2026-12-08T18:00:00+05:30').toISOString(),
    );
    expect(res1.body.grievance.originalDeadline).toBe(
      new Date('2026-12-15T18:00:00+05:30').toISOString(),
    );
    expect(res1.body.grievance.currentDeadline).toBe(res1.body.grievance.originalDeadline);

    // Verify audit & notifications created in transaction
    expect(await AuditLogModel.countDocuments({ entityId: res1.body.grievance.id })).toBe(1);
    expect(
      await NotificationOutboxModel.countDocuments({ grievanceId: res1.body.grievance.id }),
    ).toBe(4); // 2 channels x 2 recipients (L1 + contractor)

    // 2. Friday 4 Dec 2026 18:01 IST (after 18:00 cutoff -> Day 0 becomes Sat Dec 5)
    await clock.setFixed('2026-12-04T18:01:00+05:30');
    const res2 = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'other',
      subject: 'After cutoff submission',
      description: 'Submitted at 18:01 IST on Friday',
    });
    expect(res2.status).toBe(201);
    expect(res2.body.grievance.ackDeadline).toBe(
      new Date('2026-12-09T18:00:00+05:30').toISOString(),
    );
    expect(res2.body.grievance.originalDeadline).toBe(
      new Date('2026-12-16T18:00:00+05:30').toISOString(),
    );

    // 3. Submission on Sunday Dec 6 before Monday Dec 7 holiday -> Day 0 becomes Tue Dec 8
    await clock.setFixed('2026-12-06T12:00:00+05:30');
    const res3 = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'utility shifting',
      subject: 'Sunday submission before holiday',
      description: 'Submitted on Sunday before Monday holiday',
    });
    expect(res3.status).toBe(201);
    expect(res3.body.grievance.ackDeadline).toBe(
      new Date('2026-12-10T18:00:00+05:30').toISOString(),
    );
  });

  it('keeps existing grievance officer snapshot unaffected when admin updates routing rule', async () => {
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const admin = await loginAs(app, 'admin@rodic.in', SEED_PASSWORDS.ADMIN);

    const l1Old = await UserModel.findOne({ email: 'l1.pkg1@rodic.in' }).lean();
    const l1New = await UserModel.findOne({ email: 'l1.pkg2@rodic.in' }).lean();
    const l2 = await UserModel.findOne({ email: 'l2.north@rodic.in' }).lean();
    const l3 = await UserModel.findOne({ email: 'l3.hq1@rodic.in' }).lean();

    const g1Res = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Before routing change',
      description: 'Should keep l1.pkg1',
    });
    expect(g1Res.status).toBe(201);
    expect(g1Res.body.grievance.assignedOfficers.l1).toBe(l1Old!._id.toString());

    // Admin updates routing rule for PKG-1 + payment delay
    const updateRes = await admin.put('/api/admin/routing-rules').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      l1OfficerId: l1New!._id.toString(),
      l2OfficerId: l2!._id.toString(),
      l3OfficerId: l3!._id.toString(),
    });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.rule.version).toBe(2);

    // Existing grievance G1 still has l1Old
    const g1Check = await admin.get(`/api/grievances/${g1Res.body.grievance.id}`);
    expect(g1Check.body.grievance.assignedOfficers.l1).toBe(l1Old!._id.toString());

    // New grievance G2 gets l1New
    const g2Res = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'After routing change',
      description: 'Should get l1.pkg2',
    });
    expect(g2Res.status).toBe(201);
    expect(g2Res.body.grievance.assignedOfficers.l1).toBe(l1New!._id.toString());

    // Restore v1 rule as active for isolation
    await RoutingRuleModel.deleteMany({ version: { $gt: 1 } });
    await RoutingRuleModel.updateMany({}, { $set: { isActive: true } });
  });

  it('detects duplicate grievances (hit and miss) and allows linking', async () => {
    await clock.setFixed('2026-12-01T10:00:00+05:30');
    const app = createApp();
    const apex = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const bharat = await loginAs(app, 'contractor1@bharat.in', SEED_PASSWORDS.CONTRACTOR);

    const g1 = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'IPC 14 running bill unpaid for 60 days',
      description: 'Bill pending since October',
    });
    expect(g1.status).toBe(201);

    // Hit: same company, package, category, similar subject
    const hit = await apex.post('/api/grievances/check-duplicates').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Unpaid running bill IPC 14 for 60 days',
    });
    expect(hit.status).toBe(200);
    expect(hit.body.matches).toHaveLength(1);
    expect(hit.body.matches[0].id).toBe(g1.body.grievance.id);
    expect(hit.body.matches[0].similarity).toBeGreaterThanOrEqual(0.5);

    // Miss: unrelated subject
    const missSubject = await apex.post('/api/grievances/check-duplicates').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Tree cutting clearance at km 14',
    });
    expect(missSubject.status).toBe(200);
    expect(missSubject.body.matches).toHaveLength(0);

    // Miss: different company
    const missCompany = await bharat.post('/api/grievances/check-duplicates').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'IPC 14 running bill unpaid for 60 days',
    });
    expect(missCompany.status).toBe(200);
    expect(missCompany.body.matches).toHaveLength(0);

    // Miss: outside 30-day window
    await clock.jump(31 * 24 * 60 * 60 * 1000);
    const missWindow = await apex.post('/api/grievances/check-duplicates').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'IPC 14 running bill unpaid for 60 days',
    });
    expect(missWindow.status).toBe(200);
    expect(missWindow.body.matches).toHaveLength(0);

    // Linking a grievance
    const linked = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Follow-up on IPC 14',
      description: 'Linked to earlier grievance',
      linkedGrievanceId: g1.body.grievance.id,
    });
    expect(linked.status).toBe(201);
    expect(linked.body.grievance.linkedGrievanceId).toBe(g1.body.grievance.id);
  });

  it('refuses cross-company access and hides internal notes/attachments from contractors', async () => {
    const app = createApp();
    const apex = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const bharat = await loginAs(app, 'contractor1@bharat.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    const gRes = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'land or site hindrance',
      subject: 'Encroachment at km 5+200',
      description: 'Need site clearance',
    });
    const gId = gRes.body.grievance.id as string;

    // Cross-company list & detail
    const bharatList = await bharat.get('/api/grievances');
    expect(bharatList.status).toBe(200);
    expect(bharatList.body.grievances).toHaveLength(0);

    const bharatDetail = await bharat.get(`/api/grievances/${gId}`);
    expect(bharatDetail.status).toBe(404);

    // Upload public attachment as contractor & internal attachment as L1 officer
    const pubUpload = await apex
      .post(`/api/grievances/${gId}/attachments`)
      .field('visibility', 'public')
      .attach('file', Buffer.from('public site photo'), {
        filename: 'site.txt',
        contentType: 'text/plain',
      });
    expect(pubUpload.status).toBe(201);

    const contractorInternalAttempt = await apex
      .post(`/api/grievances/${gId}/attachments`)
      .field('visibility', 'internal')
      .attach('file', Buffer.from('nope'), {
        filename: 'secret.txt',
        contentType: 'text/plain',
      });
    expect(contractorInternalAttempt.status).toBe(403);

    const intUpload = await l1
      .post(`/api/grievances/${gId}/attachments`)
      .field('visibility', 'internal')
      .attach('file', Buffer.from('internal memo'), {
        filename: 'internal-memo.txt',
        contentType: 'text/plain',
      });
    expect(intUpload.status).toBe(201);
    const intAttId = intUpload.body.attachment.id as string;

    // Contractor detail hides internalNotes and internal attachment
    const apexDetail = await apex.get(`/api/grievances/${gId}`);
    expect(apexDetail.status).toBe(200);
    expect(apexDetail.body.internalNotes).toBeUndefined();
    expect(apexDetail.body.attachments).toHaveLength(1);
    expect(apexDetail.body.attachments[0].filename).toBe('site.txt');

    // Contractor cannot download internal attachment
    const intDownloadByContractor = await apex.get(
      `/api/grievances/${gId}/attachments/${intAttId}`,
    );
    expect(intDownloadByContractor.status).toBe(404);

    // Officer sees both attachments and internalNotes array
    const l1Detail = await l1.get(`/api/grievances/${gId}`);
    expect(l1Detail.status).toBe(200);
    expect(l1Detail.body.attachments).toHaveLength(2);
    expect(Array.isArray(l1Detail.body.internalNotes)).toBe(true);

    const intDownloadByOfficer = await l1.get(`/api/grievances/${gId}/attachments/${intAttId}`);
    expect(intDownloadByOfficer.status).toBe(200);
    expect(intDownloadByOfficer.text).toBe('internal memo');
  });

  it('rejects disallowed file types and oversized attachments', async () => {
    const app = createApp();
    const apex = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const gRes = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'other',
      subject: 'Upload validation test',
      description: 'Testing file limits',
    });
    const gId = gRes.body.grievance.id as string;

    const badType = await apex
      .post(`/api/grievances/${gId}/attachments`)
      .attach('file', Buffer.from('MZ'), {
        filename: 'evil.exe',
        contentType: 'application/x-msdownload',
      });
    expect(badType.status).toBe(400);
    expect(badType.body.error.code).toBe('INVALID_FILE_TYPE');

    const tooBig = await apex
      .post(`/api/grievances/${gId}/attachments`)
      .attach('file', Buffer.alloc(2 * 1024 * 1024 + 10), {
        filename: 'huge.pdf',
        contentType: 'application/pdf',
      });
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.error.code).toBe('FILE_TOO_LARGE');
  });
});
