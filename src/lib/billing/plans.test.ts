import { describe, expect, it } from 'vitest';
import { PLANS, centsToValue, getPlan, isBillingMethod } from './plans';

describe('plans', () => {
  it('includes the AI assistant in every plan (no separate AI charge)', () => {
    expect(PLANS.length).toBeGreaterThan(0);
    for (const p of PLANS) {
      expect(p.aiIncluded).toBe(true);
      expect(p.aiRepliesPerMonth).toBeGreaterThan(0);
      expect(p.priceCents).toBeGreaterThan(0);
    }
  });
  it('looks plans up by id and rejects unknown ids', () => {
    expect(getPlan('essencial')?.id).toBe('essencial');
    expect(getPlan('enterprise')).toBeNull();
    expect(getPlan(undefined)).toBeNull();
  });
  it('accepts only Pix and card', () => {
    expect(isBillingMethod('PIX')).toBe(true);
    expect(isBillingMethod('CREDIT_CARD')).toBe(true);
    expect(isBillingMethod('BOLETO')).toBe(false);
    expect(isBillingMethod(1)).toBe(false);
  });
  it('converts cents to the Asaas decimal value', () => {
    expect(centsToValue(9700)).toBe(97);
    expect(centsToValue(19790)).toBe(197.9);
  });
});
