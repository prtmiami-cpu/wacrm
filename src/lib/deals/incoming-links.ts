import type { SupabaseClient } from '@supabase/supabase-js';

type LinkScope = 'target_deal_id' | 'conversation_id' | 'released_contact_id';
export type CommercialLink = {
  conversation_id: string;
  target_deal_id: string;
  target: { title: string };
  chat: { channel: string; contact: { name: string | null } | null };
};

// RF-KOM-002b/002e. A referência detectada pela 092 não prova vínculo.
// A FK ativa fica nula após exclusão, mesmo quando o histórico permanece.
export async function incomingLinks(
  db: SupabaseClient,
  account: string,
  scope: LinkScope,
  id: string
) {
  const { data, error } = await db
    .from('incoming_analyses')
    .select(
      'conversation_id,target_deal_id,target:deals!analysis_target(title),chat:conversations(channel,contact:contacts(name))'
    )
    .eq('account_id', account)
    .eq(scope, id)
    .not('linked_at', 'is', null)
    .not('target_deal_id', 'is', null)
    .order('linked_at', { ascending: false })
    .order('id')
    .returns<CommercialLink[]>();
  if (error) throw error;
  const seen = new Set<string>();
  return data.filter((row) => {
    const pair = row.conversation_id + '/' + row.target_deal_id;
    if (!row.chat || !row.target || seen.has(pair)) return false;
    seen.add(pair);
    return true;
  });
}

export const dealUrl = (id: string) =>
  '/pipelines?deal=' + encodeURIComponent(id);
export const chatUrl = (id: string) => '/inbox?c=' + encodeURIComponent(id);
