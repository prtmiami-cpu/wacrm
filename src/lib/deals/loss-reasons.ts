/** Preset loss reasons offered when a deal is marked lost. The label
 *  (translated) is what gets stored in deals.lost_reason, so reports
 *  read naturally in the account's language. */
export const LOSS_REASON_KEYS = [
  "price",
  "competitor",
  "noResponse",
  "noInterest",
  "timing",
  "other",
] as const;

export type LossReasonKey = (typeof LOSS_REASON_KEYS)[number];
