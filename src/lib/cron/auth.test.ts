import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkCronAuth } from './auth'

function req(headers: Record<string, string> = {}) {
  return new Request('http://localhost/api/automations/cron', { headers })
}

const saved = { a: process.env.AUTOMATION_CRON_SECRET, c: process.env.CRON_SECRET }

beforeEach(() => {
  delete process.env.AUTOMATION_CRON_SECRET
  delete process.env.CRON_SECRET
})
afterEach(() => {
  if (saved.a === undefined) delete process.env.AUTOMATION_CRON_SECRET
  else process.env.AUTOMATION_CRON_SECRET = saved.a
  if (saved.c === undefined) delete process.env.CRON_SECRET
  else process.env.CRON_SECRET = saved.c
})

describe('checkCronAuth', () => {
  it('is unconfigured when no secret is set', () => {
    expect(checkCronAuth(req({ 'x-cron-secret': 'x' }))).toBe('unconfigured')
  })

  it('accepts the x-cron-secret header (external pinger)', () => {
    process.env.AUTOMATION_CRON_SECRET = 's3cret'
    expect(checkCronAuth(req({ 'x-cron-secret': 's3cret' }))).toBe('ok')
  })

  it('accepts a Bearer token (Vercel Cron) against CRON_SECRET', () => {
    process.env.CRON_SECRET = 'vercel-secret'
    expect(checkCronAuth(req({ authorization: 'Bearer vercel-secret' }))).toBe('ok')
  })

  it('accepts a Bearer token against AUTOMATION_CRON_SECRET', () => {
    process.env.AUTOMATION_CRON_SECRET = 's3cret'
    expect(checkCronAuth(req({ authorization: 'Bearer s3cret' }))).toBe('ok')
  })

  it('rejects a wrong secret, a missing header and a non-Bearer scheme', () => {
    process.env.AUTOMATION_CRON_SECRET = 's3cret'
    expect(checkCronAuth(req({ 'x-cron-secret': 'nope' }))).toBe('unauthorized')
    expect(checkCronAuth(req())).toBe('unauthorized')
    expect(checkCronAuth(req({ authorization: 'Basic s3cret' }))).toBe('unauthorized')
    expect(checkCronAuth(req({ authorization: 'Bearer s3cre' }))).toBe('unauthorized')
  })
})
