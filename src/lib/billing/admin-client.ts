import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Service-role client for billing. The billing columns on accounts
// (migrations 070 / 080) are writable only by the service role, and
// the Asaas webhook has no user session. Mirrors src/lib/ai/admin-client.ts.
let _adminClient: SupabaseClient | null = null

export function supabaseAdmin(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _adminClient
}
