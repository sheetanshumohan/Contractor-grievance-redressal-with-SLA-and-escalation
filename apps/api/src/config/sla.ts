/**
 * Centralised SLA and business rule configuration.
 * Changing any SLA value or cutoff is a single-line edit here.
 */
export const SLA_CONFIG = {
  TIMEZONE: 'Asia/Kolkata',
  L1_ACKNOWLEDGE_WORKING_DAYS: 2,
  L1_RESOLVE_WORKING_DAYS: 7,
  L2_RESOLVE_WORKING_DAYS: 5,
  L3_RESOLVE_WORKING_DAYS: 5,
  AUTO_CLOSE_WORKING_DAYS: 10,
  REOPEN_WINDOW_DAYS: 10,
  DUPLICATE_WINDOW_DAYS: 30,
  BUSINESS_CUTOFF_HOUR: 18,
  BUSINESS_CUTOFF_MINUTE: 0,
  HIGH_VALUE_THRESHOLD_INR: 2_500_000,
} as const;
