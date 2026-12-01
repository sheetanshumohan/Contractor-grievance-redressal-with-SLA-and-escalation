import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { SLA_CONFIG } from '../config/sla.js';
import type { IGrievance, UserRole } from '../models/index.js';

const istFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: SLA_CONFIG.TIMEZONE,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatIst(d: Date | null | undefined): string {
  if (!d) return '—';
  return `${istFormatter.format(d)} IST`;
}

export async function buildAcknowledgementPdfBuffer(params: {
  grievance: IGrievance;
  packageLabel: string;
  companyName: string;
}): Promise<Buffer> {
  const { grievance: g, packageLabel, companyName } = params;

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(18).text('NH Road Project — Grievance Redressal Portal', { align: 'center' });
    doc.moveDown(0.3);
    doc.fontSize(13).text('Official Acknowledgement Letter', { align: 'center' });
    doc.moveDown(1.2);

    doc.fontSize(11);
    const rows: Array<[string, string]> = [
      ['Grievance Number', g.number],
      ['Contractor Company', companyName],
      ['Road Package', packageLabel],
      ['Category', g.category],
      ['Subject', g.subject],
      ['Amount Involved', g.amount !== null ? `INR ${g.amount.toLocaleString('en-IN')}` : 'N/A'],
      ['Reference', g.reference ?? 'N/A'],
      ['Current Status', `${g.status} (Level ${g.currentLevel})`],
      ['Submitted At (IST)', formatIst(g.createdAt)],
      ['Acknowledge Deadline (IST)', formatIst(g.ackDeadline)],
      ['Original Resolution Deadline (IST)', formatIst(g.originalDeadline)],
      ['Current Resolution Deadline (IST)', formatIst(g.currentDeadline)],
    ];

    for (const [label, value] of rows) {
      doc.font('Helvetica-Bold').text(`${label}: `, { continued: true });
      doc.font('Helvetica').text(value);
      doc.moveDown(0.35);
    }

    doc.moveDown(1);
    doc
      .fontSize(9)
      .fillColor('#475569')
      .text(
        'This is a system-generated acknowledgement under the project SLA framework. All deadlines are in IST (Asia/Kolkata).',
      );

    doc.end();
  });
}

export async function buildGrievanceRegisterWorkbookBuffer(params: {
  grievances: IGrievance[];
  role: UserRole;
  internalNotesByGrievance?: Map<string, { count: number; latest: string }>;
  internalAttCountByGrievance?: Map<string, number>;
}): Promise<Buffer> {
  const { grievances, role, internalNotesByGrievance, internalAttCountByGrievance } = params;
  const isInternalAllowed = role !== 'contractor';

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Grievance Register');

  const columns: Partial<ExcelJS.Column>[] = [
    { header: 'Number', key: 'number', width: 18 },
    { header: 'Category', key: 'category', width: 24 },
    { header: 'Subject', key: 'subject', width: 36 },
    { header: 'Status', key: 'status', width: 20 },
    { header: 'Level', key: 'level', width: 8 },
    { header: 'Amount (INR)', key: 'amount', width: 16 },
    { header: 'Ack Deadline (IST)', key: 'ackDeadline', width: 24 },
    { header: 'Original Deadline (IST)', key: 'originalDeadline', width: 24 },
    { header: 'Current Deadline (IST)', key: 'currentDeadline', width: 24 },
    { header: 'Paused Working Days', key: 'pausedDays', width: 18 },
    { header: 'Breached', key: 'breached', width: 10 },
    { header: 'Satisfaction Score', key: 'ratingScore', width: 18 },
    { header: 'Satisfaction Comment', key: 'ratingComment', width: 30 },
  ];

  if (isInternalAllowed) {
    columns.push(
      { header: 'Internal Notes Count', key: 'internalNotesCount', width: 20 },
      { header: 'Latest Internal Note', key: 'latestInternalNote', width: 36 },
      { header: 'Internal Attachments Count', key: 'internalAttCount', width: 24 },
    );
  }

  sheet.columns = columns;
  sheet.getRow(1).font = { bold: true };

  for (const g of grievances) {
    const idStr = g._id.toString();
    const rowData: Record<string, unknown> = {
      number: g.number,
      category: g.category,
      subject: g.subject,
      status: g.status,
      level: `L${g.currentLevel}`,
      amount: g.amount ?? '',
      ackDeadline: formatIst(g.ackDeadline),
      originalDeadline: formatIst(g.originalDeadline),
      currentDeadline: formatIst(g.currentDeadline),
      pausedDays: g.totalPausedWorkingDays,
      breached: g.breached ? 'Yes' : 'No',
      ratingScore: g.satisfactionRating ? g.satisfactionRating.score : '',
      ratingComment: g.satisfactionRating?.comment ?? '',
    };

    if (isInternalAllowed) {
      const noteInfo = internalNotesByGrievance?.get(idStr);
      rowData.internalNotesCount = noteInfo?.count ?? 0;
      rowData.latestInternalNote = noteInfo?.latest ?? '';
      rowData.internalAttCount = internalAttCountByGrievance?.get(idStr) ?? 0;
    }

    sheet.addRow(rowData);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
