// CPF / CNPJ validation. Asaas needs one on the customer before it
// can issue a Pix or card charge, so the checkout asks for it.

export function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

function allSame(digits: string): boolean {
  return /^(\d)\1+$/.test(digits);
}

export function isValidCpf(value: string): boolean {
  const d = onlyDigits(value);
  if (d.length !== 11 || allSame(d)) return false;
  for (const pos of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < pos; i++) sum += Number(d[i]) * (pos + 1 - i);
    const check = ((sum * 10) % 11) % 10;
    if (check !== Number(d[pos])) return false;
  }
  return true;
}

export function isValidCnpj(value: string): boolean {
  const d = onlyDigits(value);
  if (d.length !== 14 || allSame(d)) return false;
  const weights = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  for (const pos of [12, 13]) {
    const w = weights.slice(13 - pos);
    let sum = 0;
    for (let i = 0; i < pos; i++) sum += Number(d[i]) * w[i];
    const rest = sum % 11;
    const check = rest < 2 ? 0 : 11 - rest;
    if (check !== Number(d[pos])) return false;
  }
  return true;
}

/** Returns the bare digits when valid, otherwise null. */
export function normalizeTaxId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const d = onlyDigits(value);
  if (d.length === 11) return isValidCpf(d) ? d : null;
  if (d.length === 14) return isValidCnpj(d) ? d : null;
  return null;
}
