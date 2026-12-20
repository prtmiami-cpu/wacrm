import { expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { incomingLinks, chatUrl, dealUrl } from './incoming-links';

const link = {
  conversation_id: 'chat1', target_deal_id: 'deal',
  target: { title: 'Reforma' },
  chat: { channel: 'whatsapp', contact: { name: 'Ana' } },
};

function client(scope: string, rows: unknown[]) {
  return createClient('https://fixture.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        expect(url.pathname).toBe('/rest/v1/incoming_analyses');
        const params = url.searchParams;
        expect(params.get('account_id')).toBe('eq.account');
        expect(params.get('linked_at')).toBe('not.is.null');
        expect(params.getAll('target_deal_id')).toContain('not.is.null');
        expect(params.getAll(scope)).toContain('eq.' + (scope === 'conversation_id' ? 'chat1' : scope === 'released_contact_id' ? 'ana' : 'deal'));
        return Response.json(rows);
      },
    },
  });
}

it('RF-KOM-002b-T10 chat → negócio definitivo da conta', async () => {
  const db = client('conversation_id', [link, { ...link, target: null }]);
  const rows = await incomingLinks(db, 'account', 'conversation_id', 'chat1');
  expect(rows.map(row => dealUrl(row.target_deal_id))).toEqual(['/pipelines?deal=deal']);
});

it('RF-KOM-002b-T11 negócio → conversas distintas, sem repetir ciclos', async () => {
  const db = client('target_deal_id', [link, link, { ...link, conversation_id: 'chat2' }]);
  const rows = await incomingLinks(db, 'account', 'target_deal_id', 'deal');
  expect(rows.map(row => chatUrl(row.conversation_id))).toEqual(['/inbox?c=chat1', '/inbox?c=chat2']);
});

it('RF-KOM-002e-T06 vínculo por contato de origem sem atribuir propriedade', async () => {
  const db = client('released_contact_id', [link]);
  const rows = await incomingLinks(db, 'account', 'released_contact_id', 'ana');
  expect(rows[0].chat.contact?.name).toBe('Ana');
  expect(rows[0].target).toEqual({ title: 'Reforma' });
});
