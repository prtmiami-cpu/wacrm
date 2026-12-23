import { NextResponse } from 'next/server'
import { checkCronAuth } from '@/lib/cron/auth'
import { supabaseAdmin } from '@/lib/channels/admin-client'
import { drainMetaQueue } from '@/lib/channels/meta-queue'
import { processClaimedMetaEvent } from '@/lib/channels/meta-worker'

export const maxDuration = 60
export async function GET(request: Request) {
  const auth = checkCronAuth(request)
  if (auth === 'unconfigured') return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  if (auth === 'unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const db = supabaseAdmin()
    const summary = await drainMetaQueue(db, event => processClaimedMetaEvent(db, event))
    return NextResponse.json(summary)
  } catch {
    return NextResponse.json({ error: 'Meta queue unavailable' }, { status: 503 })
  }
}
