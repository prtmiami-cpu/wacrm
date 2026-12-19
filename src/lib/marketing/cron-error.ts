import { uuid } from './core';

type FailureCode =
  | 'SENDER_LOOKUP'
  | 'DOMAIN_VERIFICATION'
  | 'DOMAIN_UPDATE'
  | 'QUEUE_LOOKUP'
  | 'RESERVATION'
  | 'DISPATCH_RESULT'
  | 'ACCOUNT_PROCESSING';

export class MarketingCronError extends Error {
  constructor(
    readonly code: FailureCode,
    readonly accountId?: string
  ) {
    super(code);
  }
}

// Provider errors can contain payloads, credentials and recipient addresses.
// Only emit internal codes and validated account IDs.
export function logMarketingFailure(error: unknown) {
  const failure = error instanceof MarketingCronError ? error : undefined;
  console.error({
    task: 'marketingCron',
    code: failure?.code ?? (error instanceof TypeError ? 'TypeError' : 'Error'),
    ...(uuid(failure?.accountId) ? { accountId: failure.accountId } : {}),
  });
}
