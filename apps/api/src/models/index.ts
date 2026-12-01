import { AttachmentModel } from './Attachment.js';
import { AuditLogModel } from './AuditLog.js';
import { CompanyModel } from './Company.js';
import { CounterModel } from './Counter.js';
import { EscalationModel } from './Escalation.js';
import { GrievanceModel } from './Grievance.js';
import { GrievanceMessageModel } from './GrievanceMessage.js';
import { HolidayModel } from './Holiday.js';
import { InternalNoteModel } from './InternalNote.js';
import { NotificationOutboxModel } from './NotificationOutbox.js';
import { PackageModel } from './Package.js';
import { RoutingRuleModel } from './RoutingRule.js';
import { SystemClockModel } from './SystemClock.js';
import { UserModel } from './User.js';

export * from './constants.js';
export * from './Company.js';
export * from './User.js';
export * from './Package.js';
export * from './RoutingRule.js';
export * from './Holiday.js';
export * from './Counter.js';
export * from './Grievance.js';
export * from './GrievanceMessage.js';
export * from './InternalNote.js';
export * from './Attachment.js';
export * from './Escalation.js';
export * from './NotificationOutbox.js';
export * from './AuditLog.js';
export * from './SystemClock.js';

export async function ensureAllIndexes(): Promise<void> {
  await Promise.all([
    UserModel.syncIndexes(),
    CompanyModel.syncIndexes(),
    PackageModel.syncIndexes(),
    RoutingRuleModel.syncIndexes(),
    HolidayModel.syncIndexes(),
    GrievanceModel.syncIndexes(),
    GrievanceMessageModel.syncIndexes(),
    InternalNoteModel.syncIndexes(),
    AttachmentModel.syncIndexes(),
    EscalationModel.syncIndexes(),
    NotificationOutboxModel.syncIndexes(),
    AuditLogModel.syncIndexes(),
    SystemClockModel.syncIndexes(),
    CounterModel.syncIndexes(),
  ]);
}
