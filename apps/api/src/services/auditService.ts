import crypto from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import { AuditLogModel, CounterModel, type IAuditLog } from '../models/index.js';
import { clock } from './clock.js';

export const AUDIT_GENESIS_HASH = '0'.repeat(64);
const AUDIT_COUNTER_ID = 'audit-log-seq';

export interface AuditActor {
  id: string | null;
  name: string;
  role: string;
}

export interface RecordAuditParams {
  actor: AuditActor;
  action: string;
  entity: string;
  entityId: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  businessTime?: Date;
  isInternal?: boolean;
}

export interface AuditVerificationResult {
  valid: boolean;
  totalEntries: number;
  brokenAtSeq?: number;
  brokenAtId?: string;
  reason?: string;
}

function computeEntryHash(payload: {
  seq: number;
  prevHash: string;
  entityType: string;
  entityId: string;
  actorId: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  isInternal: boolean;
  occurredAt: string;
}): string {
  const serialized = JSON.stringify(payload);
  return crypto.createHash('sha256').update(serialized).digest('hex');
}

export const auditService = {
  async record(params: RecordAuditParams, session?: ClientSession): Promise<IAuditLog> {
    const businessTime = params.businessTime ?? (await clock.now());
    const isInternal = params.isInternal ?? false;

    const counter = await CounterModel.findOneAndUpdate(
      { _id: AUDIT_COUNTER_ID },
      { $inc: { seq: 1 } },
      { upsert: true, new: true, session },
    );
    const seq = counter.seq;

    let prevHash = AUDIT_GENESIS_HASH;
    if (seq > 1) {
      const prevEntry = await AuditLogModel.findOne({ seq: seq - 1 }, null, { session }).lean();
      if (prevEntry) {
        prevHash = prevEntry.hash;
      }
    }

    const actorIdStr = params.actor.id ?? null;
    const hash = computeEntryHash({
      seq,
      prevHash,
      entityType: params.entity,
      entityId: params.entityId,
      actorId: actorIdStr,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: params.action,
      field: params.field,
      oldValue: params.oldValue ?? null,
      newValue: params.newValue ?? null,
      isInternal,
      occurredAt: businessTime.toISOString(),
    });

    const [created] = await AuditLogModel.create(
      [
        {
          seq,
          prevHash,
          hash,
          entityType: params.entity,
          entityId: params.entityId,
          actorId: actorIdStr ? new mongoose.Types.ObjectId(actorIdStr) : null,
          actorName: params.actor.name,
          actorRole: params.actor.role,
          action: params.action,
          field: params.field,
          oldValue: params.oldValue ?? null,
          newValue: params.newValue ?? null,
          isInternal,
          occurredAt: businessTime,
        },
      ],
      { session },
    );

    if (!created) {
      throw new Error('Failed to create audit log entry');
    }

    return created;
  },

  async verifyChain(): Promise<AuditVerificationResult> {
    const entries = await AuditLogModel.find({}).sort({ seq: 1 }).lean();
    let expectedPrevHash = AUDIT_GENESIS_HASH;

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      if (entry.seq !== i + 1) {
        return {
          valid: false,
          totalEntries: entries.length,
          brokenAtSeq: entry.seq,
          brokenAtId: entry._id.toString(),
          reason: `Sequence gap or mismatch: expected seq ${i + 1}, got ${entry.seq}`,
        };
      }

      if (entry.prevHash !== expectedPrevHash) {
        return {
          valid: false,
          totalEntries: entries.length,
          brokenAtSeq: entry.seq,
          brokenAtId: entry._id.toString(),
          reason: `prevHash mismatch at seq ${entry.seq}`,
        };
      }

      const expectedHash = computeEntryHash({
        seq: entry.seq,
        prevHash: entry.prevHash,
        entityType: entry.entityType,
        entityId: entry.entityId,
        actorId: entry.actorId ? entry.actorId.toString() : null,
        actorName: entry.actorName,
        actorRole: entry.actorRole,
        action: entry.action,
        field: entry.field,
        oldValue: entry.oldValue ?? null,
        newValue: entry.newValue ?? null,
        isInternal: entry.isInternal,
        occurredAt: entry.occurredAt.toISOString(),
      });

      if (entry.hash !== expectedHash) {
        return {
          valid: false,
          totalEntries: entries.length,
          brokenAtSeq: entry.seq,
          brokenAtId: entry._id.toString(),
          reason: `Hash mismatch at seq ${entry.seq} (entry was tampered with)`,
        };
      }

      expectedPrevHash = entry.hash;
    }

    return {
      valid: true,
      totalEntries: entries.length,
    };
  },
};
