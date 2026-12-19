// ============================================================
// Minimal Asaas REST client (v3) — only what the checkout needs.
//
// Card data never touches this app: both Pix and card are paid on
// the Asaas hosted invoice page (`invoiceUrl`), so there is no PCI
// scope here.
//
// Env:
//   ASAAS_API_KEY  — required; sandbox key ($aact_hmlg_...) in dev
//   ASAAS_API_URL  — optional; defaults to the sandbox so a missing
//                    setting can never charge real money
// ============================================================

import type { BillingMethod } from './plans';

export const ASAAS_SANDBOX_URL = 'https://api-sandbox.asaas.com/v3';
export const ASAAS_PRODUCTION_URL = 'https://api.asaas.com/v3';

export class AsaasNotConfiguredError extends Error {
  constructor() {
    super('ASAAS_API_KEY is not set');
    this.name = 'AsaasNotConfiguredError';
  }
}

export class AsaasApiError extends Error {
  constructor(
    readonly status: number,
    readonly details: unknown,
  ) {
    super(`Asaas API error ${status}`);
    this.name = 'AsaasApiError';
  }
}

export interface AsaasConfig {
  apiKey: string;
  baseUrl: string;
  fetchImpl?: typeof fetch;
}

export function asaasConfigFromEnv(env: Record<string, string | undefined> = process.env): AsaasConfig {
  const apiKey = env.ASAAS_API_KEY?.trim();
  if (!apiKey) throw new AsaasNotConfiguredError();
  const baseUrl = (env.ASAAS_API_URL?.trim() || ASAAS_SANDBOX_URL).replace(/\/+$/, '');
  return { apiKey, baseUrl };
}

export interface AsaasSubscriptionInput {
  customer: string;
  billingType: BillingMethod;
  value: number;
  nextDueDate: string;
  description: string;
  externalReference: string;
}

export interface AsaasPayment {
  id: string;
  status: string;
  invoiceUrl?: string;
}

export function createAsaasClient(config: AsaasConfig) {
  const doFetch = config.fetchImpl ?? fetch;

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await doFetch(`${config.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'replika-crm',
        access_token: config.apiKey,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    if (!res.ok) throw new AsaasApiError(res.status, json);
    return json as T;
  }

  return {
    createCustomer(input: { name: string; cpfCnpj: string; externalReference: string }) {
      return call<{ id: string }>('POST', '/customers', input);
    },
    updateCustomer(id: string, input: { cpfCnpj: string }) {
      return call<{ id: string }>('POST', `/customers/${encodeURIComponent(id)}`, input);
    },
    createSubscription(input: AsaasSubscriptionInput) {
      return call<{ id: string }>('POST', '/subscriptions', { ...input, cycle: 'MONTHLY' });
    },
    updateSubscription(
      id: string,
      input: Pick<AsaasSubscriptionInput, 'billingType' | 'value' | 'description'>,
    ) {
      return call<{ id: string }>('POST', `/subscriptions/${encodeURIComponent(id)}`, {
        ...input,
        updatePendingPayments: true,
      });
    },
    async listSubscriptionPayments(id: string, status?: string): Promise<AsaasPayment[]> {
      const qs = status ? `?status=${encodeURIComponent(status)}` : '';
      const res = await call<{ data?: AsaasPayment[] }>(
        'GET',
        `/subscriptions/${encodeURIComponent(id)}/payments${qs}`,
      );
      return res?.data ?? [];
    },
  };
}

export type AsaasClient = ReturnType<typeof createAsaasClient>;

/** Today's date in Brasília as YYYY-MM-DD (Asaas due dates are local). */
export function todayInBrazil(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
