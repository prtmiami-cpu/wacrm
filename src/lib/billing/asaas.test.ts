import { describe, expect, it, vi } from 'vitest';
import {
  ASAAS_SANDBOX_URL,
  AsaasApiError,
  AsaasNotConfiguredError,
  asaasConfigFromEnv,
  createAsaasClient,
  todayInBrazil,
} from './asaas';

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

describe('asaasConfigFromEnv', () => {
  it('requires an API key', () => {
    expect(() => asaasConfigFromEnv({})).toThrow(AsaasNotConfiguredError);
  });
  it('defaults to the sandbox so a missing URL never charges real money', () => {
    expect(asaasConfigFromEnv({ ASAAS_API_KEY: 'k' }).baseUrl).toBe(
      ASAAS_SANDBOX_URL,
    );
  });
  it('uses ASAAS_API_URL without a trailing slash', () => {
    const cfg = asaasConfigFromEnv({
      ASAAS_API_KEY: 'k',
      ASAAS_API_URL: 'https://api.asaas.com/v3/',
    });
    expect(cfg.baseUrl).toBe('https://api.asaas.com/v3');
  });
});

describe('createAsaasClient', () => {
  it('sends the key in the access_token header and a monthly subscription', async () => {
    const fetchImpl = fakeFetch(200, { id: 'sub_1' });
    const client = createAsaasClient({ apiKey: 'key', baseUrl: 'https://x/v3', fetchImpl });
    const res = await client.createSubscription({
      customer: 'cus_1',
      billingType: 'PIX',
      value: 97,
      nextDueDate: '2026-12-19',
      description: 'd',
      externalReference: 'acc',
    });
    expect(res.id).toBe('sub_1');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x/v3/subscriptions');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).access_token).toBe('key');
    expect(JSON.parse(init.body as string)).toMatchObject({ cycle: 'MONTHLY', billingType: 'PIX', value: 97 });
  });

  it('updates pending payments when the plan changes', async () => {
    const fetchImpl = fakeFetch(200, { id: 'sub_1' });
    const client = createAsaasClient({ apiKey: 'key', baseUrl: 'https://x/v3', fetchImpl });
    await client.updateSubscription('sub_1', { billingType: 'CREDIT_CARD', value: 197, description: 'd' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x/v3/subscriptions/sub_1');
    expect(JSON.parse(init.body as string).updatePendingPayments).toBe(true);
  });

  it('lists payments filtered by status', async () => {
    const fetchImpl = fakeFetch(200, { data: [{ id: 'pay_1', status: 'PENDING', invoiceUrl: 'u' }] });
    const client = createAsaasClient({ apiKey: 'key', baseUrl: 'https://x/v3', fetchImpl });
    const list = await client.listSubscriptionPayments('sub_1', 'PENDING');
    expect(list[0].invoiceUrl).toBe('u');
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe(
      'https://x/v3/subscriptions/sub_1/payments?status=PENDING',
    );
  });

  it('throws AsaasApiError with the status on failure', async () => {
    const client = createAsaasClient({
      apiKey: 'key',
      baseUrl: 'https://x/v3',
      fetchImpl: fakeFetch(400, { errors: [{ code: 'invalid' }] }),
    });
    await expect(client.createCustomer({ name: 'n', cpfCnpj: '1', externalReference: 'a' })).rejects.toMatchObject({
      name: 'AsaasApiError',
      status: 400,
    });
    expect(AsaasApiError).toBeDefined();
  });
});

describe('todayInBrazil', () => {
  it('uses the Brasília date, not UTC', () => {
    // 02:00 UTC on the 20th is still the 19th in São Paulo (UTC-3).
    expect(todayInBrazil(new Date('2026-12-20T02:00:00Z'))).toBe('2026-12-19');
  });
});
