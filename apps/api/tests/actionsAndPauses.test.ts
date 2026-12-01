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
} from '../src/models/index.js';
import { clock } from '../src/services/clock.js';

describe('officer/contractor actions, clock pauses, and private notes', () => {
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

  it('pauses for 2 working days across weekend/holiday, supports multiple pauses, and keeps originalDeadline', async () => {
    const now = await clock.now();
    await HolidayModel.create({
      date: '2026-12-07',
      name: 'Test Holiday',
      year: 2026,
      createdAt: now,
    });

    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    // Raise on Fri 4 Dec 2026 17:00 IST (Mon 7 Dec holiday)
    await clock.setFixed('2026-12-04T17:00:00+05:30');
    const createRes = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'IPC 14 unpaid bill',
      description: 'Need payment release',
    });
    expect(createRes.status).toBe(201);
    const gId = createRes.body.grievance.id as string;
    const expectedOriginal = new Date('2026-12-15T18:00:00+05:30').toISOString();
    expect(createRes.body.grievance.originalDeadline).toBe(expectedOriginal);

    // L1 acknowledges -> starts review -> requests info (pause #1 on Fri Dec 4 17:30)
    await clock.setFixed('2026-12-04T17:30:00+05:30');
    expect((await l1.post(`/api/grievances/${gId}/acknowledge`)).status).toBe(200);
    expect((await l1.post(`/api/grievances/${gId}/start-review`)).status).toBe(200);

    const reqInfo1 = await l1
      .post(`/api/grievances/${gId}/request-info`)
      .send({ message: 'Please attach signed IPC 14 copy' });
    expect(reqInfo1.status).toBe(200);
    expect(reqInfo1.body.grievance.status).toBe('Awaiting contractor');
    expect(reqInfo1.body.grievance.pausedAt).not.toBeNull();

    // Contractor replies on Tue Dec 8 11:00 IST -> 2 working days paused (Sat Dec 5, Tue Dec 8)
    await clock.setFixed('2026-12-08T11:00:00+05:30');
    const reply1 = await contractor
      .post(`/api/grievances/${gId}/reply`)
      .send({ message: 'Attached signed IPC 14 copy' });
    expect(reply1.status).toBe(200);
    expect(reply1.body.grievance.status).toBe('Under review');
    expect(reply1.body.grievance.pausedAt).toBeNull();
    expect(reply1.body.grievance.totalPausedWorkingDays).toBe(2);
    expect(reply1.body.grievance.originalDeadline).toBe(expectedOriginal);
    expect(reply1.body.grievance.currentDeadline).toBe(
      new Date('2026-12-17T18:00:00+05:30').toISOString(),
    );

    // Pause #2: Thu Dec 10 -> Fri Dec 11 (1 working day)
    await clock.setFixed('2026-12-10T10:00:00+05:30');
    expect(
      (
        await l1
          .post(`/api/grievances/${gId}/request-info`)
          .send({ message: 'Need GST invoice too' })
      ).status,
    ).toBe(200);

    await clock.setFixed('2026-12-11T15:00:00+05:30');
    const reply2 = await contractor
      .post(`/api/grievances/${gId}/reply`)
      .send({ message: 'GST invoice attached' });
    expect(reply2.status).toBe(200);
    expect(reply2.body.grievance.totalPausedWorkingDays).toBe(3);
    expect(reply2.body.grievance.originalDeadline).toBe(expectedOriginal);
    expect(reply2.body.grievance.currentDeadline).toBe(
      new Date('2026-12-18T18:00:00+05:30').toISOString(),
    );

    // Resolve -> Dispute -> Resolve -> Accept
    const resolve1 = await l1
      .post(`/api/grievances/${gId}/resolve`)
      .send({ reply: 'Approved for payment' });
    expect(resolve1.status).toBe(200);
    expect(resolve1.body.grievance.status).toBe('Resolved');

    const dispute = await contractor
      .post(`/api/grievances/${gId}/dispute`)
      .send({ reason: 'Interest component missing' });
    expect(dispute.status).toBe(200);
    expect(dispute.body.grievance.status).toBe('Reopened');
    expect(dispute.body.grievance.reopenCount).toBe(1);

    const resolve2 = await l1
      .post(`/api/grievances/${gId}/resolve`)
      .send({ reply: 'Interest component added' });
    expect(resolve2.status).toBe(200);

    const accept = await contractor.post(`/api/grievances/${gId}/accept`);
    expect(accept.status).toBe(200);
    expect(accept.body.grievance.status).toBe('Closed');
  });

  it('never leaks internal notes, internal attachments, or internal events to contractors', async () => {
    const app = createApp();
    const contractor = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    const createRes = await contractor.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'drawing approval delay',
      subject: 'Bridge abutment drawing pending',
      description: 'Drawing submitted 20 days ago',
    });
    const gId = createRes.body.grievance.id as string;

    // L1 adds private internal note and internal attachment
    const noteRes = await l1
      .post(`/api/grievances/${gId}/internal-notes`)
      .send({ body: 'SECRET_INTERNAL_COMMENT: Contractor claim is inflated' });
    expect(noteRes.status).toBe(201);
    const noteId = noteRes.body.internalNote.id as string;

    const intAttRes = await l1
      .post(`/api/grievances/${gId}/attachments`)
      .field('visibility', 'internal')
      .attach('file', Buffer.from('SECRET_INTERNAL_FILE'), {
        filename: 'internal-audit.txt',
        contentType: 'text/plain',
      });
    expect(intAttRes.status).toBe(201);
    const intAttId = intAttRes.body.attachment.id as string;

    // Direct ID & collection routes blocked for contractor
    expect((await contractor.get(`/api/grievances/${gId}/internal-notes`)).status).toBe(403);
    expect((await contractor.get(`/api/internal-notes/${noteId}`)).status).toBe(403);
    expect((await contractor.get(`/api/grievances/${gId}/attachments/${intAttId}`)).status).toBe(
      404,
    );

    // Contractor grievance detail excludes internal notes, internal attachments, and internal audit entries
    const detail = await contractor.get(`/api/grievances/${gId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.internalNotes).toBeUndefined();
    expect(detail.body.attachments).toHaveLength(0);
    const detailJson = JSON.stringify(detail.body);
    expect(detailJson).not.toContain('SECRET_INTERNAL_COMMENT');
    expect(detailJson).not.toContain('internal-audit.txt');
    expect(detailJson).not.toContain('ADD_INTERNAL_NOTE');

    // Contractor notifications exclude internal events
    const notifRes = await contractor.get('/api/notifications');
    expect(notifRes.status).toBe(200);
    const notifJson = JSON.stringify(notifRes.body);
    expect(notifJson).not.toContain('SECRET_INTERNAL_COMMENT');
    expect(notifJson).not.toContain('internal-audit.txt');
    expect(notifJson).not.toContain('INTERNAL');

    // Officer CAN read internal notes
    const l1Notes = await l1.get(`/api/grievances/${gId}/internal-notes`);
    expect(l1Notes.status).toBe(200);
    expect(l1Notes.body.internalNotes).toHaveLength(1);
    expect(l1Notes.body.internalNotes[0].body).toContain('SECRET_INTERNAL_COMMENT');
  });
});
