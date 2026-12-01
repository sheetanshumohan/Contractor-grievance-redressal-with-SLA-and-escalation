import { SLA_CONFIG } from '../config/sla.js';

export interface VariantRoutingDecision {
  initialLevel: 1 | 2;
  ackWorkingDays: number;
  resolveWorkingDays: number;
  auditReason: string | null;
}

/**
 * Variant A:
 * Grievances with an amount strictly greater than Rs 25 lakh (2,500,000 INR)
 * skip Level 1 and start at Level 2 with a 5-working-day resolution deadline.
 * Level 2 officer still acknowledges within 2 working days.
 */
export function evaluateInitialRoutingLevel(amount?: number | null): VariantRoutingDecision {
  if (typeof amount === 'number' && amount > SLA_CONFIG.HIGH_VALUE_THRESHOLD_INR) {
    return {
      initialLevel: 2,
      ackWorkingDays: SLA_CONFIG.L1_ACKNOWLEDGE_WORKING_DAYS,
      resolveWorkingDays: SLA_CONFIG.L2_RESOLVE_WORKING_DAYS,
      auditReason: 'started at Level 2: amount over threshold',
    };
  }

  return {
    initialLevel: 1,
    ackWorkingDays: SLA_CONFIG.L1_ACKNOWLEDGE_WORKING_DAYS,
    resolveWorkingDays: SLA_CONFIG.L1_RESOLVE_WORKING_DAYS,
    auditReason: null,
  };
}
