import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import { SLA_CONFIG } from '../config/sla.js';
import {
  toAttachmentDto,
  toAuditDto,
  toGrievanceDto,
  toInternalNoteDto,
  toMessageDto,
} from '../lib/grievanceDto.js';
import { DUPLICATE_SIMILARITY_THRESHOLD, jaccardSimilarity } from '../lib/similarity.js';
import { evaluateInitialRoutingLevel } from '../lib/variantRules.js';
import {
  addWorkingDays,
  effectiveStartDate,
  getIstParts,
  workingDaysBetween,
} from '../lib/workingCalendar.js';
import { requireAuth, requireRole, type AuthUser } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  ATTACHMENT_VISIBILITIES,
  AttachmentModel,
  AuditLogModel,
  CompanyModel,
  GRIEVANCE_CATEGORIES,
  GRIEVANCE_STATUSES,
  GrievanceMessageModel,
  GrievanceModel,
  HolidayModel,
  InternalNoteModel,
  PackageModel,
  RoutingRuleModel,
  nextGrievanceNumber,
  type IGrievance,
} from '../models/index.js';
import { auditService } from '../services/auditService.js';
import { clock } from '../services/clock.js';
import {
  buildAcknowledgementPdfBuffer,
  buildGrievanceRegisterWorkbookBuffer,
} from '../services/exportService.js';
import { transitionGrievanceStatus } from '../services/grievanceStateService.js';
import { notificationService } from '../services/notificationService.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'text/plain']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ATTACHMENT_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(
        new AppError(
          400,
          'INVALID_FILE_TYPE',
          `Unsupported file type '${file.mimetype}'. Allowed: PDF, PNG, JPEG, TXT`,
        ),
      );
      return;
    }
    cb(null, true);
  },
});

const checkDuplicatesSchema = z.object({
  packageId: z.string().optional(),
  packageCode: z.string().trim().optional(),
  category: z.enum(GRIEVANCE_CATEGORIES),
  subject: z.string().trim().min(1).max(200),
});

const createGrievanceSchema = z.object({
  packageId: z.string().optional(),
  packageCode: z.string().trim().optional(),
  category: z.enum(GRIEVANCE_CATEGORIES),
  subject: z.string().trim().min(3).max(200),
  description: z.string().trim().min(5).max(5000),
  amount: z.number().nonnegative().nullable().optional(),
  reference: z.string().trim().max(120).nullable().optional(),
  linkedGrievanceId: z.string().nullable().optional(),
});

const transitionSchema = z.object({
  toStatus: z.enum(GRIEVANCE_STATUSES),
});

const messageBodySchema = z.object({
  message: z.string().trim().min(1).max(5000),
});

const resolveBodySchema = z.object({
  reply: z.string().trim().min(1).max(5000),
});

const disputeBodySchema = z.object({
  reason: z.string().trim().min(1).max(5000),
});

const internalNoteBodySchema = z.object({
  body: z.string().trim().min(1).max(5000),
});

const ratingBodySchema = z.object({
  score: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
});

const acceptBodySchema = z
  .object({
    rating: ratingBodySchema.optional(),
  })
  .optional();

async function resolvePackage(packageId?: string, packageCode?: string) {
  if (!packageId && !packageCode) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Either packageId or packageCode is required');
  }
  const pkg = packageId
    ? await PackageModel.findById(packageId).lean()
    : await PackageModel.findOne({ code: packageCode!.toUpperCase() }).lean();
  if (!pkg) {
    throw new AppError(404, 'PACKAGE_NOT_FOUND', 'Package not found');
  }
  return pkg;
}

function canAccessGrievance(user: AuthUser, grievance: IGrievance): boolean {
  if (user.role === 'admin') {
    return true;
  }
  if (user.role === 'contractor') {
    return user.companyId !== null && grievance.companyId.toString() === user.companyId;
  }
  if (user.role === 'l1_officer') {
    return grievance.currentLevel === 1 && grievance.assignedOfficers.l1.toString() === user.id;
  }
  if (user.role === 'l2_officer') {
    return grievance.currentLevel === 2 && grievance.assignedOfficers.l2.toString() === user.id;
  }
  if (user.role === 'l3_officer') {
    return grievance.currentLevel === 3 && grievance.assignedOfficers.l3.toString() === user.id;
  }
  return false;
}

function csvCell(value: unknown): string {
  const str = String(value ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

function buildScopeFilter(user: AuthUser): Record<string, unknown> {
  if (user.role === 'contractor') {
    return user.companyId
      ? { companyId: new mongoose.Types.ObjectId(user.companyId) }
      : { _id: null };
  }
  if (user.role === 'l1_officer') {
    return { currentLevel: 1, 'assignedOfficers.l1': new mongoose.Types.ObjectId(user.id) };
  }
  if (user.role === 'l2_officer') {
    return { currentLevel: 2, 'assignedOfficers.l2': new mongoose.Types.ObjectId(user.id) };
  }
  if (user.role === 'l3_officer') {
    return { currentLevel: 3, 'assignedOfficers.l3': new mongoose.Types.ObjectId(user.id) };
  }
  return {};
}

export function createGrievancesRouter(): Router {
  const router = Router();

  router.post(
    '/check-duplicates',
    requireAuth,
    requireRole('contractor'),
    async (req, res, next) => {
      try {
        const input = checkDuplicatesSchema.parse(req.body);
        if (!req.user?.companyId) {
          throw new AppError(400, 'MISSING_COMPANY', 'Contractor must belong to a company');
        }

        const pkg = await resolvePackage(input.packageId, input.packageCode);
        const now = await clock.now();
        const windowStart = clock.toDate(
          now.getTime() - SLA_CONFIG.DUPLICATE_WINDOW_DAYS * MS_PER_DAY,
        );

        const candidates = await GrievanceModel.find({
          companyId: new mongoose.Types.ObjectId(req.user.companyId),
          packageId: pkg._id,
          category: input.category,
          createdAt: { $gte: windowStart },
        })
          .sort({ createdAt: -1 })
          .lean();

        const matches = candidates
          .map((c) => ({
            id: c._id.toString(),
            number: c.number,
            subject: c.subject,
            status: c.status,
            createdAt: c.createdAt.toISOString(),
            similarity: Math.round(jaccardSimilarity(input.subject, c.subject) * 1000) / 1000,
          }))
          .filter((m) => m.similarity >= DUPLICATE_SIMILARITY_THRESHOLD)
          .sort((a, b) => b.similarity - a.similarity);

        res.status(200).json({
          threshold: DUPLICATE_SIMILARITY_THRESHOLD,
          matches,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post('/', requireAuth, requireRole('contractor'), async (req, res, next) => {
    try {
      const input = createGrievanceSchema.parse(req.body);
      if (!req.user?.companyId) {
        throw new AppError(400, 'MISSING_COMPANY', 'Contractor must belong to a company');
      }
      const pkg = await resolvePackage(input.packageId, input.packageCode);

      let linkedObjId: mongoose.Types.ObjectId | null = null;
      if (input.linkedGrievanceId) {
        if (!mongoose.Types.ObjectId.isValid(input.linkedGrievanceId)) {
          throw new AppError(400, 'INVALID_ID', 'Invalid linkedGrievanceId');
        }
        const linked = await GrievanceModel.findOne({
          _id: new mongoose.Types.ObjectId(input.linkedGrievanceId),
          companyId: new mongoose.Types.ObjectId(req.user.companyId),
        }).lean();
        if (!linked) {
          throw new AppError(404, 'LINKED_GRIEVANCE_NOT_FOUND', 'Linked grievance not found');
        }
        linkedObjId = linked._id;
      }

      const session = await mongoose.startSession();
      let createdDto: ReturnType<typeof toGrievanceDto> | null = null;

      try {
        await session.withTransaction(async () => {
          const rule = await RoutingRuleModel.findOne({
            packageId: pkg._id,
            category: input.category,
            isActive: true,
          })
            .session(session)
            .lean();
          if (!rule) {
            throw new AppError(
              400,
              'ROUTING_RULE_NOT_FOUND',
              `No active routing rule for ${pkg.code} / ${input.category}`,
            );
          }

          const now = await clock.now();
          const year = getIstParts(now).year;
          const number = await nextGrievanceNumber(year, session);
          const holidayDocs = await HolidayModel.find({}, { date: 1 }, { session }).lean();
          const holidays = new Set(holidayDocs.map((h) => h.date));

          const startDay = effectiveStartDate(now, holidays);
          const variant = evaluateInitialRoutingLevel(input.amount);
          const ackDeadline = addWorkingDays(startDay, variant.ackWorkingDays, holidays);
          const resolveDeadline = addWorkingDays(startDay, variant.resolveWorkingDays, holidays);

          const [doc] = await GrievanceModel.create(
            [
              {
                number,
                companyId: new mongoose.Types.ObjectId(req.user!.companyId!),
                packageId: pkg._id,
                createdBy: new mongoose.Types.ObjectId(req.user!.id),
                category: input.category,
                subject: input.subject,
                description: input.description,
                amount: input.amount ?? null,
                reference: input.reference ?? null,
                linkedGrievanceId: linkedObjId,
                status: 'Submitted',
                currentLevel: variant.initialLevel,
                assignedOfficers: {
                  l1: rule.l1OfficerId,
                  l2: rule.l2OfficerId,
                  l3: rule.l3OfficerId,
                },
                ackDeadline,
                originalDeadline: resolveDeadline,
                currentDeadline: resolveDeadline,
                createdAt: now,
                updatedAt: now,
              },
            ],
            { session },
          );

          await GrievanceMessageModel.create(
            [
              {
                grievanceId: doc!._id,
                senderId: new mongoose.Types.ObjectId(req.user!.id),
                senderRole: req.user!.role,
                kind: 'submission',
                body: input.description,
                createdAt: now,
              },
            ],
            { session },
          );

          await auditService.record(
            {
              actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
              action: 'CREATE',
              entity: 'Grievance',
              entityId: doc!._id.toString(),
              field: 'status',
              oldValue: null,
              newValue: 'Submitted',
              businessTime: now,
              isInternal: false,
            },
            session,
          );

          if (variant.auditReason) {
            await auditService.record(
              {
                actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
                action: 'VARIANT_A_ROUTING',
                entity: 'Grievance',
                entityId: doc!._id.toString(),
                field: 'currentLevel',
                oldValue: 1,
                newValue: variant.auditReason,
                businessTime: now,
                isInternal: false,
              },
              session,
            );
          }

          const initialOfficerId = variant.initialLevel === 2 ? rule.l2OfficerId : rule.l1OfficerId;

          await notificationService.enqueue(
            {
              grievanceId: doc!._id.toString(),
              recipientId: initialOfficerId.toString(),
              eventType: 'GRIEVANCE_SUBMITTED',
              subject: `New grievance ${number} assigned`,
              body: `Grievance ${number} (${input.category}) has been submitted for ${pkg.code} at Level ${variant.initialLevel}.`,
              createdAt: now,
            },
            session,
          );

          await notificationService.enqueue(
            {
              grievanceId: doc!._id.toString(),
              recipientId: req.user!.id,
              eventType: 'GRIEVANCE_SUBMITTED',
              subject: `Grievance ${number} received`,
              body: `Your grievance ${number} has been logged with acknowledge deadline ${ackDeadline.toISOString()}.`,
              createdAt: now,
            },
            session,
          );

          createdDto = toGrievanceDto(doc!.toObject());
        });
      } finally {
        await session.endSession();
      }

      res.status(201).json({ grievance: createdDto });
    } catch (err) {
      next(err);
    }
  });

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const user = req.user!;
      const filter: Record<string, unknown> = {};

      if (user.role === 'contractor') {
        if (!user.companyId) {
          res.status(200).json({ grievances: [] });
          return;
        }
        filter.companyId = new mongoose.Types.ObjectId(user.companyId);
      } else if (user.role === 'l1_officer') {
        filter.currentLevel = 1;
        filter['assignedOfficers.l1'] = new mongoose.Types.ObjectId(user.id);
      } else if (user.role === 'l2_officer') {
        filter.currentLevel = 2;
        filter['assignedOfficers.l2'] = new mongoose.Types.ObjectId(user.id);
      } else if (user.role === 'l3_officer') {
        filter.currentLevel = 3;
        filter['assignedOfficers.l3'] = new mongoose.Types.ObjectId(user.id);
      }

      if (typeof req.query.status === 'string' && req.query.status) {
        filter.status = req.query.status;
      }
      if (typeof req.query.category === 'string' && req.query.category) {
        filter.category = req.query.category;
      }
      if (
        typeof req.query.packageId === 'string' &&
        mongoose.Types.ObjectId.isValid(req.query.packageId)
      ) {
        filter.packageId = new mongoose.Types.ObjectId(req.query.packageId);
      }
      if (req.query.breached === 'true') {
        filter.breached = true;
      }

      const [grievances, now, holidayDocs] = await Promise.all([
        GrievanceModel.find(filter).sort({ createdAt: -1 }).lean(),
        clock.now(),
        HolidayModel.find({}, { date: 1 }).lean(),
      ]);
      const holidays = new Set(holidayDocs.map((h) => h.date));

      res.status(200).json({
        grievances: grievances.map((g) => {
          const remaining =
            now.getTime() > g.currentDeadline.getTime()
              ? -workingDaysBetween(g.currentDeadline, now, holidays)
              : workingDaysBetween(now, g.currentDeadline, holidays);
          return toGrievanceDto(g, remaining);
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/export', requireAuth, async (req, res, next) => {
    try {
      const filter = buildScopeFilter(req.user!);
      const grievances = await GrievanceModel.find(filter).sort({ createdAt: -1 }).lean();
      const header = [
        'Number',
        'Category',
        'Subject',
        'Status',
        'Level',
        'Amount',
        'AckDeadline',
        'OriginalDeadline',
        'CurrentDeadline',
        'Breached',
      ].join(',');

      const rows = grievances.map((g) =>
        [
          csvCell(g.number),
          csvCell(g.category),
          csvCell(g.subject),
          csvCell(g.status),
          csvCell(g.currentLevel),
          csvCell(g.amount ?? ''),
          csvCell(g.ackDeadline.toISOString()),
          csvCell(g.originalDeadline.toISOString()),
          csvCell(g.currentDeadline.toISOString()),
          csvCell(g.breached),
        ].join(','),
      );

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="grievances-export.csv"');
      res.status(200).send([header, ...rows].join('\n'));
    } catch (err) {
      next(err);
    }
  });

  router.get('/export.xlsx', requireAuth, async (req, res, next) => {
    try {
      const filter = buildScopeFilter(req.user!);
      const grievances = await GrievanceModel.find(filter).sort({ createdAt: -1 }).lean();

      let internalNotesByGrievance: Map<string, { count: number; latest: string }> | undefined;
      let internalAttCountByGrievance: Map<string, number> | undefined;

      if (req.user!.role !== 'contractor' && grievances.length > 0) {
        const ids = grievances.map((g) => g._id);
        const [notes, internalAtts] = await Promise.all([
          InternalNoteModel.find({ grievanceId: { $in: ids } })
            .sort({ createdAt: 1 })
            .lean(),
          AttachmentModel.find({ grievanceId: { $in: ids }, visibility: 'internal' })
            .select({ grievanceId: 1 })
            .lean(),
        ]);

        internalNotesByGrievance = new Map();
        for (const n of notes) {
          const key = n.grievanceId.toString();
          const prev = internalNotesByGrievance.get(key);
          internalNotesByGrievance.set(key, {
            count: (prev?.count ?? 0) + 1,
            latest: n.body,
          });
        }

        internalAttCountByGrievance = new Map();
        for (const a of internalAtts) {
          const key = a.grievanceId.toString();
          internalAttCountByGrievance.set(key, (internalAttCountByGrievance.get(key) ?? 0) + 1);
        }
      }

      const buffer = await buildGrievanceRegisterWorkbookBuffer({
        grievances,
        role: req.user!.role,
        internalNotesByGrievance,
        internalAttCountByGrievance,
      });

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', 'attachment; filename="grievance-register.xlsx"');
      res.status(200).send(buffer);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/acknowledgement.pdf', requireAuth, async (req, res, next) => {
    try {
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
      }
      const grievance = await GrievanceModel.findById(id).lean();
      if (!grievance || !canAccessGrievance(req.user!, grievance)) {
        throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
      }

      const [pkg, company] = await Promise.all([
        PackageModel.findById(grievance.packageId).lean(),
        CompanyModel.findById(grievance.companyId).lean(),
      ]);

      const buffer = await buildAcknowledgementPdfBuffer({
        grievance,
        packageLabel: pkg ? `${pkg.code} — ${pkg.name}` : grievance.packageId.toString(),
        companyName: company ? company.name : grievance.companyId.toString(),
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${grievance.number}-acknowledgement.pdf"`,
      );
      res.status(200).send(buffer);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', requireAuth, async (req, res, next) => {
    try {
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
      }

      const grievance = await GrievanceModel.findById(id).lean();
      if (!grievance || !canAccessGrievance(req.user!, grievance)) {
        throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
      }

      const isContractor = req.user!.role === 'contractor';

      const [messages, attachments, auditEntries, now, holidayDocs] = await Promise.all([
        GrievanceMessageModel.find({ grievanceId: grievance._id }).sort({ createdAt: 1 }).lean(),
        AttachmentModel.find(
          isContractor
            ? { grievanceId: grievance._id, visibility: 'public' }
            : { grievanceId: grievance._id },
        )
          .sort({ createdAt: 1 })
          .lean(),
        AuditLogModel.find(
          isContractor
            ? { entityType: 'Grievance', entityId: id, isInternal: false }
            : { entityType: 'Grievance', entityId: id },
        )
          .sort({ seq: 1 })
          .lean(),
        clock.now(),
        HolidayModel.find({}, { date: 1 }).lean(),
      ]);

      const holidays = new Set(holidayDocs.map((h) => h.date));
      const slaRemainingWorkingDays =
        now.getTime() > grievance.currentDeadline.getTime()
          ? -workingDaysBetween(grievance.currentDeadline, now, holidays)
          : workingDaysBetween(now, grievance.currentDeadline, holidays);

      const response: Record<string, unknown> = {
        grievance: toGrievanceDto(grievance, slaRemainingWorkingDays),
        messages: messages.map(toMessageDto),
        attachments: attachments.map(toAttachmentDto),
        auditTrail: auditEntries.map(toAuditDto),
      };

      if (!isContractor) {
        const notes = await InternalNoteModel.find({ grievanceId: grievance._id })
          .sort({ createdAt: 1 })
          .lean();
        response.internalNotes = notes.map(toInternalNoteDto);
      }

      res.status(200).json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/attachments',
    requireAuth,
    (req, res, next) => {
      upload.single('file')(req, res, (err) => {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            next(
              new AppError(
                400,
                'FILE_TOO_LARGE',
                `Attachment exceeds maximum size of ${MAX_ATTACHMENT_BYTES} bytes`,
              ),
            );
            return;
          }
          next(new AppError(400, 'UPLOAD_ERROR', err.message));
          return;
        }
        next(err);
      });
    },
    async (req, res, next) => {
      try {
        const id = String(req.params.id);
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
        }
        if (!req.file) {
          throw new AppError(400, 'FILE_REQUIRED', 'No file uploaded in field "file"');
        }

        const visibilityRaw =
          typeof req.body?.visibility === 'string' ? req.body.visibility : 'public';
        const visibility = z.enum(ATTACHMENT_VISIBILITIES).parse(visibilityRaw);

        if (req.user!.role === 'contractor' && visibility === 'internal') {
          throw new AppError(403, 'FORBIDDEN', 'Contractors cannot upload internal attachments');
        }

        const grievance = await GrievanceModel.findById(id).lean();
        if (!grievance || !canAccessGrievance(req.user!, grievance)) {
          throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
        }

        const now = await clock.now();
        const [attachment] = await AttachmentModel.create([
          {
            grievanceId: grievance._id,
            uploadedBy: new mongoose.Types.ObjectId(req.user!.id),
            visibility,
            filename: req.file.originalname,
            mimeType: req.file.mimetype,
            sizeBytes: req.file.size,
            contentBase64: req.file.buffer.toString('base64'),
            createdAt: now,
          },
        ]);

        await auditService.record({
          actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
          action: 'ADD_ATTACHMENT',
          entity: 'Grievance',
          entityId: grievance._id.toString(),
          field: visibility === 'internal' ? 'internalAttachment' : 'attachment',
          oldValue: null,
          newValue: attachment!.filename,
          businessTime: now,
          isInternal: visibility === 'internal',
        });

        res.status(201).json({ attachment: toAttachmentDto(attachment!.toObject()) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/:id/attachments/:attachmentId', requireAuth, async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const attachmentId = String(req.params.attachmentId);
      if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(attachmentId)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid ID');
      }

      const grievance = await GrievanceModel.findById(id).lean();
      if (!grievance || !canAccessGrievance(req.user!, grievance)) {
        throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
      }

      const attachment = await AttachmentModel.findOne({
        _id: new mongoose.Types.ObjectId(attachmentId),
        grievanceId: grievance._id,
      }).lean();

      if (
        !attachment ||
        (req.user!.role === 'contractor' && attachment.visibility === 'internal')
      ) {
        throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');
      }

      const buffer = Buffer.from(attachment.contentBase64, 'base64');
      res.setHeader('Content-Type', attachment.mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${attachment.filename.replace(/"/g, '')}"`,
      );
      res.status(200).send(buffer);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/transition', requireAuth, async (req, res, next) => {
    try {
      const { toStatus } = transitionSchema.parse(req.body);
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
      }

      const existing = await GrievanceModel.findById(id).lean();
      if (!existing || !canAccessGrievance(req.user!, existing)) {
        throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
      }

      const updated = await transitionGrievanceStatus({
        grievanceId: id,
        toStatus,
        actor: {
          id: req.user!.id,
          name: req.user!.name,
          role: req.user!.role,
        },
      });

      res.status(200).json({ grievance: toGrievanceDto(updated) });
    } catch (err) {
      next(err);
    }
  });

  // Officer actions
  router.post(
    '/:id/acknowledge',
    requireAuth,
    requireRole('l1_officer', 'l2_officer', 'l3_officer'),
    async (req, res, next) => {
      try {
        const id = String(req.params.id);
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
        }
        const existing = await GrievanceModel.findById(id).lean();
        if (!existing || !canAccessGrievance(req.user!, existing)) {
          throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
        }
        const updated = await transitionGrievanceStatus({
          grievanceId: id,
          toStatus: 'Acknowledged',
          actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
          notify: {
            recipientTarget: 'contractor',
            eventType: 'GRIEVANCE_ACKNOWLEDGED',
            subject: `Grievance ${existing.number} acknowledged`,
            body: `Your grievance ${existing.number} has been acknowledged by ${req.user!.name}.`,
          },
        });
        res.status(200).json({ grievance: toGrievanceDto(updated) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/start-review',
    requireAuth,
    requireRole('l1_officer', 'l2_officer', 'l3_officer'),
    async (req, res, next) => {
      try {
        const id = String(req.params.id);
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
        }
        const existing = await GrievanceModel.findById(id).lean();
        if (!existing || !canAccessGrievance(req.user!, existing)) {
          throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
        }
        const updated = await transitionGrievanceStatus({
          grievanceId: id,
          toStatus: 'Under review',
          actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
          notify: {
            recipientTarget: 'contractor',
            eventType: 'GRIEVANCE_UNDER_REVIEW',
            subject: `Grievance ${existing.number} under review`,
            body: `Your grievance ${existing.number} is now under review.`,
          },
        });
        res.status(200).json({ grievance: toGrievanceDto(updated) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/request-info',
    requireAuth,
    requireRole('l1_officer', 'l2_officer', 'l3_officer'),
    async (req, res, next) => {
      try {
        const id = String(req.params.id);
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
        }
        const { message } = messageBodySchema.parse(req.body);
        const existing = await GrievanceModel.findById(id).lean();
        if (!existing || !canAccessGrievance(req.user!, existing)) {
          throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
        }
        const updated = await transitionGrievanceStatus({
          grievanceId: id,
          toStatus: 'Awaiting contractor',
          actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
          publicMessage: { kind: 'officer_request', body: message },
          notify: {
            recipientTarget: 'contractor',
            eventType: 'GRIEVANCE_INFO_REQUESTED',
            subject: `Information requested for ${existing.number}`,
            body: message,
          },
        });
        res.status(200).json({ grievance: toGrievanceDto(updated) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/resolve',
    requireAuth,
    requireRole('l1_officer', 'l2_officer', 'l3_officer'),
    async (req, res, next) => {
      try {
        const id = String(req.params.id);
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
        }
        const { reply } = resolveBodySchema.parse(req.body);
        const existing = await GrievanceModel.findById(id).lean();
        if (!existing || !canAccessGrievance(req.user!, existing)) {
          throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
        }
        const updated = await transitionGrievanceStatus({
          grievanceId: id,
          toStatus: 'Resolved',
          actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
          publicMessage: { kind: 'resolution', body: reply },
          notify: {
            recipientTarget: 'contractor',
            eventType: 'GRIEVANCE_RESOLVED',
            subject: `Grievance ${existing.number} resolved`,
            body: reply,
          },
        });
        res.status(200).json({ grievance: toGrievanceDto(updated) });
      } catch (err) {
        next(err);
      }
    },
  );

  // Contractor actions
  router.post('/:id/reply', requireAuth, requireRole('contractor'), async (req, res, next) => {
    try {
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
      }
      const { message } = messageBodySchema.parse(req.body);
      const existing = await GrievanceModel.findById(id).lean();
      if (!existing || !canAccessGrievance(req.user!, existing)) {
        throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
      }
      const updated = await transitionGrievanceStatus({
        grievanceId: id,
        toStatus: 'Under review',
        actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
        publicMessage: { kind: 'contractor_reply', body: message },
        notify: {
          recipientTarget: 'current_officer',
          eventType: 'CONTRACTOR_REPLIED',
          subject: `Contractor replied on ${existing.number}`,
          body: message,
        },
      });
      res.status(200).json({ grievance: toGrievanceDto(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/accept', requireAuth, requireRole('contractor'), async (req, res, next) => {
    try {
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
      }
      const body = acceptBodySchema.parse(req.body);
      const existing = await GrievanceModel.findById(id).lean();
      if (!existing || !canAccessGrievance(req.user!, existing)) {
        throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
      }
      let updated = await transitionGrievanceStatus({
        grievanceId: id,
        toStatus: 'Closed',
        actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
        notify: {
          recipientTarget: 'current_officer',
          eventType: 'GRIEVANCE_CLOSED',
          subject: `Grievance ${existing.number} accepted and closed`,
          body: `Contractor accepted resolution for ${existing.number}.`,
        },
      });

      if (body?.rating) {
        const now = await clock.now();
        const rated = await GrievanceModel.findByIdAndUpdate(
          id,
          {
            $set: {
              satisfactionRating: {
                score: body.rating.score,
                comment: body.rating.comment ?? null,
                ratedAt: now,
              },
              updatedAt: now,
            },
          },
          { new: true, lean: true },
        );
        if (rated) {
          updated = rated;
          await auditService.record({
            actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
            action: 'RATE_GRIEVANCE',
            entity: 'Grievance',
            entityId: id,
            field: 'satisfactionRating',
            oldValue: null,
            newValue: `${body.rating.score}/5`,
            businessTime: now,
            isInternal: false,
          });
        }
      }

      res.status(200).json({ grievance: toGrievanceDto(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/rate', requireAuth, requireRole('contractor'), async (req, res, next) => {
    try {
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
      }
      const rating = ratingBodySchema.parse(req.body);
      const existing = await GrievanceModel.findById(id).lean();
      if (!existing || !canAccessGrievance(req.user!, existing)) {
        throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
      }
      if (existing.status !== 'Closed') {
        throw new AppError(
          400,
          'INVALID_STATE',
          'Satisfaction rating can only be submitted after grievance is Closed',
        );
      }
      if (existing.satisfactionRating) {
        throw new AppError(409, 'ALREADY_RATED', 'Grievance has already been rated');
      }

      const now = await clock.now();
      const updated = await GrievanceModel.findByIdAndUpdate(
        id,
        {
          $set: {
            satisfactionRating: {
              score: rating.score,
              comment: rating.comment ?? null,
              ratedAt: now,
            },
            updatedAt: now,
          },
        },
        { new: true, lean: true },
      );

      await auditService.record({
        actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
        action: 'RATE_GRIEVANCE',
        entity: 'Grievance',
        entityId: id,
        field: 'satisfactionRating',
        oldValue: null,
        newValue: `${rating.score}/5`,
        businessTime: now,
        isInternal: false,
      });

      res.status(200).json({ grievance: toGrievanceDto(updated!) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/dispute', requireAuth, requireRole('contractor'), async (req, res, next) => {
    try {
      const id = String(req.params.id);
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
      }
      const { reason } = disputeBodySchema.parse(req.body);
      const existing = await GrievanceModel.findById(id).lean();
      if (!existing || !canAccessGrievance(req.user!, existing)) {
        throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
      }
      const updated = await transitionGrievanceStatus({
        grievanceId: id,
        toStatus: 'Reopened',
        actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
        publicMessage: { kind: 'reopen', body: reason },
        notify: {
          recipientTarget: 'current_officer',
          eventType: 'GRIEVANCE_REOPENED',
          subject: `Grievance ${existing.number} disputed and reopened`,
          body: reason,
        },
      });
      res.status(200).json({ grievance: toGrievanceDto(updated) });
    } catch (err) {
      next(err);
    }
  });

  // Internal notes (strictly officer / admin only)
  router.get(
    '/:id/internal-notes',
    requireAuth,
    requireRole('l1_officer', 'l2_officer', 'l3_officer', 'admin'),
    async (req, res, next) => {
      try {
        const id = String(req.params.id);
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
        }
        const existing = await GrievanceModel.findById(id).lean();
        if (!existing || !canAccessGrievance(req.user!, existing)) {
          throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
        }
        const notes = await InternalNoteModel.find({ grievanceId: existing._id })
          .sort({ createdAt: 1 })
          .lean();
        res.status(200).json({ internalNotes: notes.map(toInternalNoteDto) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/internal-notes',
    requireAuth,
    requireRole('l1_officer', 'l2_officer', 'l3_officer', 'admin'),
    async (req, res, next) => {
      try {
        const id = String(req.params.id);
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new AppError(400, 'INVALID_ID', 'Invalid grievance ID');
        }
        const { body } = internalNoteBodySchema.parse(req.body);
        const existing = await GrievanceModel.findById(id).lean();
        if (!existing || !canAccessGrievance(req.user!, existing)) {
          throw new AppError(404, 'GRIEVANCE_NOT_FOUND', 'Grievance not found');
        }

        const now = await clock.now();
        const [note] = await InternalNoteModel.create([
          {
            grievanceId: existing._id,
            authorId: new mongoose.Types.ObjectId(req.user!.id),
            authorRole: req.user!.role,
            body,
            createdAt: now,
          },
        ]);

        await auditService.record({
          actor: { id: req.user!.id, name: req.user!.name, role: req.user!.role },
          action: 'ADD_INTERNAL_NOTE',
          entity: 'Grievance',
          entityId: existing._id.toString(),
          field: 'internalNote',
          oldValue: null,
          newValue: '[INTERNAL_NOTE]',
          businessTime: now,
          isInternal: true,
        });

        res.status(201).json({ internalNote: toInternalNoteDto(note!.toObject()) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
