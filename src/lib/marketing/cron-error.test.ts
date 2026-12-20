import { afterEach, expect, it, vi } from 'vitest';
import { MarketingCronError, logMarketingFailure } from './cron-error';
import { marketingCron } from './jobs';
import type { SupabaseClient } from '@supabase/supabase-js';

afterEach(() => {
  vi.restoreAllMocks();
});

it('logs only internal fields for provider and unexpected errors', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  logMarketingFailure(
    Object.assign(new TypeError('body'), {
      name: 'sensitive',
      code: 'sensitive',
      token: 'sensitive',
      email: 'test@example.invalid',
    })
  );
  logMarketingFailure(
    new MarketingCronError('DOMAIN_UPDATE', 'test@example.invalid')
  );
  expect(log.mock.calls).toEqual([
    [{ task: 'marketingCron', code: 'TypeError' }],
    [{ task: 'marketingCron', code: 'DOMAIN_UPDATE' }],
  ]);
});

it('attributes a failed job to the sender without exposing the underlying exception', async () => {
  const accountId = crypto.randomUUID();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('private'));
  const db = {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: async () => ({ data: [{ account_id: accountId }] }),
    delete: () => {
      throw new Error('private');
    },
  };
  await marketingCron(db as unknown as SupabaseClient).catch(
    logMarketingFailure
  );
  expect(log.mock.calls).toEqual([
    [{ task: 'marketingCron', code: 'DOMAIN_VERIFICATION' }],
    [{ task: 'marketingCron', code: 'ACCOUNT_PROCESSING', accountId }],
  ]);
});
