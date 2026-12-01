import ExcelJS from 'exceljs';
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

describe('Step 14 stretch features: PDF acknowledgement, satisfaction rating, Excel export', () => {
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

  it('generates acknowledgement letter PDF for contractor and officer, and blocks cross-company access', async () => {
    const app = createApp();
    const apex = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const bharat = await loginAs(app, 'contractor1@bharat.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    const gRes = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'PDF Ack Test',
      description: 'Testing PDF acknowledgement letter',
    });
    const gId = gRes.body.grievance.id as string;
    const gNumber = gRes.body.grievance.number as string;

    const pdfContractor = await apex
      .get(`/api/grievances/${gId}/acknowledgement.pdf`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdfContractor.status).toBe(200);
    expect(pdfContractor.headers['content-type']).toContain('application/pdf');
    expect(pdfContractor.headers['content-disposition']).toContain(
      `${gNumber}-acknowledgement.pdf`,
    );
    expect((pdfContractor.body as Buffer).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const pdfOfficer = await l1.get(`/api/grievances/${gId}/acknowledgement.pdf`);
    expect(pdfOfficer.status).toBe(200);

    const pdfCrossCompany = await bharat.get(`/api/grievances/${gId}/acknowledgement.pdf`);
    expect(pdfCrossCompany.status).toBe(404);
  });

  it('records contractor satisfaction rating (1-5 + comment) at closure and surfaces it on dashboard', async () => {
    const app = createApp();
    const apex = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);
    const admin = await loginAs(app, 'admin@rodic.in', SEED_PASSWORDS.ADMIN);

    const gRes = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'Rating Test',
      description: 'Testing satisfaction rating at closure',
    });
    const gId = gRes.body.grievance.id as string;

    await l1.post(`/api/grievances/${gId}/acknowledge`);
    await l1.post(`/api/grievances/${gId}/start-review`);
    await l1.post(`/api/grievances/${gId}/resolve`).send({ reply: 'Paid in full' });

    // Cannot rate before Closed
    expect((await apex.post(`/api/grievances/${gId}/rate`).send({ score: 5 })).status).toBe(400);

    // Accept and rate in one step (or via /rate)
    const acceptRes = await apex.post(`/api/grievances/${gId}/accept`).send({
      rating: { score: 5, comment: 'Quick and fair resolution' },
    });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.grievance.status).toBe('Closed');
    expect(acceptRes.body.grievance.satisfactionRating.score).toBe(5);
    expect(acceptRes.body.grievance.satisfactionRating.comment).toBe('Quick and fair resolution');

    // Duplicate rating rejected
    expect((await apex.post(`/api/grievances/${gId}/rate`).send({ score: 4 })).status).toBe(409);

    // Visible to officer on detail and on dashboard
    const l1Detail = await l1.get(`/api/grievances/${gId}`);
    expect(l1Detail.body.grievance.satisfactionRating.score).toBe(5);

    const dash = await admin.get('/api/dashboard');
    expect(dash.status).toBe(200);
    expect(dash.body.satisfactionSummary).toEqual({
      ratedCount: 1,
      averageScore: 5,
    });
  });

  it('exports Excel register (.xlsx) scoped by role with zero internal data for contractors', async () => {
    const app = createApp();
    const apex = await loginAs(app, 'contractor1@apex.in', SEED_PASSWORDS.CONTRACTOR);
    const bharat = await loginAs(app, 'contractor1@bharat.in', SEED_PASSWORDS.CONTRACTOR);
    const l1 = await loginAs(app, 'l1.pkg1@rodic.in', SEED_PASSWORDS.OFFICER);

    const gApex = await apex.post('/api/grievances').send({
      packageCode: 'PKG-1',
      category: 'payment delay',
      subject: 'APEX_EXCEL_ROW',
      description: 'Apex row',
    });
    await bharat.post('/api/grievances').send({
      packageCode: 'PKG-2',
      category: 'other',
      subject: 'BHARAT_EXCEL_ROW',
      description: 'Bharat row',
    });

    await l1
      .post(`/api/grievances/${gApex.body.grievance.id}/internal-notes`)
      .send({ body: 'SECRET_EXCEL_INTERNAL_NOTE' });

    const parseBinary = (
      res: NodeJS.ReadableStream,
      cb: (err: Error | null, data: Buffer) => void,
    ) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };

    // Contractor Excel export: only Apex rows, no internal columns or internal note text
    const apexXlsx = await apex.get('/api/grievances/export.xlsx').buffer(true).parse(parseBinary);
    expect(apexXlsx.status).toBe(200);
    expect(apexXlsx.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );

    const wbContractor = new ExcelJS.Workbook();
    await wbContractor.xlsx.load(apexXlsx.body as unknown as ArrayBuffer);
    const wsContractor = wbContractor.getWorksheet('Grievance Register')!;
    const contractorText = JSON.stringify(wsContractor.getSheetValues());
    expect(contractorText).toContain('APEX_EXCEL_ROW');
    expect(contractorText).not.toContain('BHARAT_EXCEL_ROW');
    expect(contractorText).not.toContain('SECRET_EXCEL_INTERNAL_NOTE');
    expect(contractorText).not.toContain('Latest Internal Note');

    // Officer Excel export: includes internal columns and internal note text
    const l1Xlsx = await l1.get('/api/grievances/export.xlsx').buffer(true).parse(parseBinary);
    expect(l1Xlsx.status).toBe(200);
    const wbOfficer = new ExcelJS.Workbook();
    await wbOfficer.xlsx.load(l1Xlsx.body as unknown as ArrayBuffer);
    const wsOfficer = wbOfficer.getWorksheet('Grievance Register')!;
    const officerText = JSON.stringify(wsOfficer.getSheetValues());
    expect(officerText).toContain('APEX_EXCEL_ROW');
    expect(officerText).toContain('Latest Internal Note');
    expect(officerText).toContain('SECRET_EXCEL_INTERNAL_NOTE');
  });
});
