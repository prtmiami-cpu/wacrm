import { describe, expect, it } from 'vitest';
import { checkAsaasWebhookAuth } from './webhook-auth';

const req = (token?: string) =>
  new Request('https://x/api/billing/webhook', {
    method: 'POST',
    headers: token ? { 'asaas-access-token': token } : {},
  });

describe('checkAsaasWebhookAuth', () => {
  it('is unconfigured without a token', () => expect(checkAsaasWebhookAuth(req('a'), '')).toBe('unconfigured'));
  it('accepts the right token', () => expect(checkAsaasWebhookAuth(req('secret'), 'secret')).toBe('ok'));
  it('rejects a wrong or missing token', () => {
    expect(checkAsaasWebhookAuth(req('nope'), 'secret')).toBe('unauthorized');
    expect(checkAsaasWebhookAuth(req(), 'secret')).toBe('unauthorized');
  });
});
