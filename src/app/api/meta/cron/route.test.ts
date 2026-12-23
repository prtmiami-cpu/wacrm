import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'
const { drain, admin } = vi.hoisted(() => ({ drain:vi.fn(), admin:vi.fn() }))
vi.mock('@/lib/channels/admin-client', () => ({supabaseAdmin:admin}))
vi.mock('@/lib/channels/meta-queue', () => ({drainMetaQueue:drain}))
vi.mock('@/lib/channels/meta-worker', () => ({processClaimedMetaEvent:vi.fn()}))
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks()})
const request=(secret?:string)=>new Request('http://localhost/api/meta/cron',{headers:secret?{Authorization:'Bearer '+secret}:{}})
describe('Meta cron authentication and recovery',()=>{
  it('fails closed when unconfigured and does not access DB',async()=>{
    vi.stubEnv('CRON_SECRET',undefined);vi.stubEnv('AUTOMATION_CRON_SECRET',undefined)
    expect((await GET(request())).status).toBe(503);expect(admin).not.toHaveBeenCalled()
  })
  it('denies absent/wrong credentials',async()=>{
    vi.stubEnv('CRON_SECRET','local-test');vi.stubEnv('AUTOMATION_CRON_SECRET',undefined)
    expect((await GET(request())).status).toBe(401)
    expect((await GET(request('wrong'))).status).toBe(401)
    expect(admin).not.toHaveBeenCalled()
  })
  it('authenticates Vercel bearer and surfaces worker failure',async()=>{
    vi.stubEnv('CRON_SECRET','local-test');vi.stubEnv('AUTOMATION_CRON_SECRET',undefined)
    drain.mockResolvedValueOnce({completed:1,failed:0,stale:0}).mockRejectedValueOnce(new Error('offline'))
    expect(await (await GET(request('local-test'))).json()).toEqual({completed:1,failed:0,stale:0})
    expect((await GET(request('local-test'))).status).toBe(503)
  })
})
