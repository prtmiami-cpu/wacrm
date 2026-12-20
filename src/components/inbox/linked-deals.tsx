'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import {
  dealUrl,
  incomingLinks,
  type CommercialLink,
} from '@/lib/deals/incoming-links';

export function LinkedDeals({
  account,
  scope,
  id,
}: {
  account: string;
  scope: 'conversation_id' | 'released_contact_id';
  id: string;
}) {
  const t = useTranslations('Inbox.incomingLink');
  const [links, setLinks] = useState<CommercialLink[] | null>([]);
  useEffect(() => {
    let current = 0;
    function reload() {
      const version = ++current;
      incomingLinks(createClient(), account, scope, id)
        .then((rows) => {
          if (version === current) setLinks(rows);
        })
        .catch(() => {
          if (version === current) setLinks(null);
        });
    }
    reload();
    window.addEventListener('incoming-linked', reload);
    return () => {
      current++;
      window.removeEventListener('incoming-linked', reload);
    };
  }, [account, scope, id]);
  if (!links) return <p role="alert">{t('readError')}</p>;
  if (!links.length) return null;
  return (
    <section className="mb-4 space-y-2 text-sm">
      <h4 className="font-medium">{t('viaChat')}</h4>
      {links.map((row) => (
        <Link
          className="text-primary block break-words underline"
          key={row.conversation_id + row.target_deal_id}
          href={dealUrl(row.target_deal_id)}
        >
          {row.target.title} · #{row.target_deal_id.slice(0, 8)} ·{' '}
          {row.chat.channel} #{row.conversation_id.slice(-8)}
        </Link>
      ))}
    </section>
  );
}
