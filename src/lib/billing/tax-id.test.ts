import { describe, expect, it } from 'vitest';
import { isValidCnpj, isValidCpf, normalizeTaxId } from './tax-id';

describe('tax id', () => {
  it('validates CPF check digits', () => {
    expect(isValidCpf('529.982.247-25')).toBe(true);
    expect(isValidCpf('529.982.247-26')).toBe(false);
    expect(isValidCpf('111.111.111-11')).toBe(false);
  });
  it('validates CNPJ check digits', () => {
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCnpj('11.222.333/0001-82')).toBe(false);
    expect(isValidCnpj('00000000000000')).toBe(false);
  });
  it('normalizes to bare digits or null', () => {
    expect(normalizeTaxId('529.982.247-25')).toBe('52998224725');
    expect(normalizeTaxId('11.222.333/0001-81')).toBe('11222333000181');
    expect(normalizeTaxId('123')).toBeNull();
    expect(normalizeTaxId(null)).toBeNull();
  });
});
