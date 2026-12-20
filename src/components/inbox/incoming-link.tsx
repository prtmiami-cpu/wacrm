'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';

type Options = {
  source: string;
  source_name: string | null;
  version: number;
  selected: string | null;
  options: {
    id: string;
    title: string;
    contact_id: string;
    contact_name: string | null;
    pipeline: string;
  }[];
};

export function IncomingLink({
  analysis,
  conversation,
  onLinked,
}: {
  analysis: string;
  conversation: string;
  onLinked: (id: string, title: string) => void;
}) {
  const t = useTranslations('Inbox.incomingLink');
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [options, setOptions] = useState<Options | null>(null);
  const [choice, setChoice] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<'failed' | 'conflict' | null>(null);

  function reset() {
    setOptions(null);
    setChoice('');
    setConfirmed(false);
    setNotice(null);
  }

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(async () => {
      const { data, error } = await createClient().rpc(
        'incoming_link_options',
        { p_analysis: analysis, p_search: search.trim(), p_offset: offset }
      );
      if (!active) return;
      if (error || !data) setNotice(error ? 'failed' : 'conflict');
      else setOptions(data);
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [analysis, open, search, offset]);

  const target = options?.options.find((d) => d.id === choice);
  const distinct = target && target.contact_id !== options?.source;
  async function link() {
    if (!target || !options || saving || (distinct && !confirmed)) return;
    setSaving(true);
    try {
      const res = await fetch(
        '/api/conversations/' + conversation + '/incoming',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'link',
            analysisId: analysis,
            dealId: target.id,
            version: options.version,
            sourceContactId: options.source,
            destinationContactId: target.contact_id,
            confirmDistinct: confirmed,
          }),
        }
      );
      if (!res.ok) {
        reset();
        setNotice(res.status === 409 ? 'conflict' : 'failed');
        return;
      }
      const deal = await res.json();
      onLinked(deal.id, deal.title);
      window.dispatchEvent(new Event('incoming-linked'));
    } catch {
      setNotice('failed');
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return;
        reset();
        setSearch('');
        setOffset(0);
        setOpen(next);
      }}
    >
      <DialogTrigger className="bg-card text-primary border-b px-4 py-2 text-left text-sm font-medium underline">
        {t('open')}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('open')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <input
          type="search"
          aria-label={t('search')}
          placeholder={t('search')}
          disabled={saving}
          className="w-full rounded border p-2 text-sm"
          value={search}
          onChange={(e) => {
            reset();
            setSearch(e.target.value);
            setOffset(0);
          }}
        />
        {options && (
          <>
            <div className="max-h-56 overflow-y-auto">
              {!options.options.length && (
                <p className="text-sm">{t('empty')}</p>
              )}
              {options.options.slice(0, 20).map((d) => (
                <label
                  key={d.id}
                  className="flex cursor-pointer items-center gap-3 border-b p-2 text-sm"
                >
                  <input
                    type="radio"
                    name="destination"
                    checked={choice === d.id}
                    disabled={saving}
                    onChange={() => {
                      setChoice(d.id);
                      setConfirmed(false);
                      setNotice(null);
                    }}
                  />
                  <span className="min-w-0 break-words">
                    <strong>{d.title}</strong> #{d.id.slice(0, 8)}
                    {options.selected === d.id && (
                      <span className="text-primary"> · {t('pending')}</span>
                    )}
                    <span className="text-muted-foreground block">
                      {d.pipeline} · {d.contact_name} #
                      {d.contact_id.slice(0, 8)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {(offset > 0 || options.options.length > 20) && (
              <div className="flex justify-between">
                <Button
                  variant="outline"
                  disabled={saving || !offset}
                  onClick={() => {
                    reset();
                    setOffset(offset - 20);
                  }}
                >
                  {t('previous')}
                </Button>
                <Button
                  variant="outline"
                  disabled={saving || options.options.length <= 20}
                  onClick={() => {
                    reset();
                    setOffset(offset + 20);
                  }}
                >
                  {t('next')}
                </Button>
              </div>
            )}
            {target && distinct && (
              <label className="flex items-start gap-2 rounded border p-3 text-sm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={saving}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                <span>
                  {t('confirm', {
                    source:
                      (options.source_name ?? '') +
                      ' #' +
                      options.source.slice(0, 8),
                    destination:
                      (target.contact_name ?? '') +
                      ' #' +
                      target.contact_id.slice(0, 8),
                  })}
                </span>
              </label>
            )}
          </>
        )}
        {notice && (
          <p role="alert" className="text-destructive text-sm">
            {t(notice)}
          </p>
        )}
        <Button
          disabled={!target || saving || (!!distinct && !confirmed)}
          onClick={link}
        >
          {t('submit')}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
