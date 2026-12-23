"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";

import Link from "next/link";
import { dealUrl } from "@/lib/deals/incoming-links";
import { IncomingLink } from "./incoming-link";

type Reference = {
  duplicate: boolean;
  linked_deal_id: string | null;
  provisional: { status: string; stage: { kind: string } } | null;
  id: string;
  multiple_open: boolean;
  target_deal_id: string | null;
  target: { title: string } | null;
};

export function IncomingDuplicate({
  conversationId,
  resyncToken,
  inboundRevision,
}: {
  conversationId: string;
  resyncToken: number;
  inboundRevision: string;
}) {
  const { accountRole } = useAuth();
  const linkText = useTranslations("Inbox.incomingLink");
  const [reference, setReference] = useState<Reference | null>(null);

  // Primeiro ingresso ou retorno elegível podem chegar com o chat aberto.
  // O INSERT e a nova análise ficam visíveis juntos após o commit; a revisão
  // muda mesmo quando já existiam mensagens recebidas neste chat.
  useEffect(() => {
    let active = true;
    const query = createClient()
      .from("incoming_analyses")
      .select(
        "id,duplicate,linked_deal_id,multiple_open,target_deal_id,target:deals!analysis_target(title),provisional:deals!incoming_analyses_account_id_provisional_deal_id_fkey(status,stage:pipeline_stages(kind))"
      )
      .eq("live_conversation_id", conversationId)
      .order("cycle", { ascending: false })
      .limit(1)
      .maybeSingle<Reference>();
    void query.then(({ data }) => {
      if (active) setReference(data);
    });
    return () => {
      active = false;
    };
  }, [conversationId, resyncToken, inboundRevision]);

  if (!reference) return null;
  if (reference.linked_deal_id)
    return (
      <div role="status" className="bg-card border-b px-4 py-2 text-sm">
        {reference.target_deal_id && reference.target ? (
          <Link className="text-primary underline" href={dealUrl(reference.target_deal_id)}>
            {linkText("linked")} · {reference.target.title} #{reference.linked_deal_id.slice(0, 8)}
          </Link>
        ) : <span>{linkText("removed")} #{reference.linked_deal_id.slice(0,8)}</span>}
      </div>
    );
  const pending =
    reference.duplicate ||
    (reference.provisional?.status === "open" && reference.provisional.stage?.kind === "incoming");
  if (!pending) return null;
  return (
    <>
      {reference.duplicate && <DuplicateInfo reference={reference} resyncToken={resyncToken} />}
      {accountRole && accountRole !== "viewer" && (
        <IncomingLink
          key={reference.id}
          analysis={reference.id}
          conversation={conversationId}
          onLinked={(id, title) =>
            setReference({
              ...reference,
              linked_deal_id: id,
              target_deal_id: id,
              target: { title },
            })
          }
        />
      )}
    </>
  );
}

function DuplicateInfo({ reference, resyncToken }: { reference: Reference; resyncToken: number }) {
  const t = useTranslations("Inbox.messageThread");
  if (reference.multiple_open && !reference.target_deal_id) {
    return (
      <PendingSelection key={reference.id} analysis={reference.id} resyncToken={resyncToken} />
    );
  }
  if (!reference?.target || !reference.target_deal_id) return null;
  return (
    <div role="status" className="bg-card flex items-center gap-2 border-b px-4 py-2 text-sm">
      <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-950">
        duplicate
      </span>
      <span className="truncate" title={reference.target.title}>
        {t("duplicateDeal", { title: reference.target.title })}
      </span>
      <span className="shrink-0" title={reference.target_deal_id}>
        #{reference.target_deal_id.slice(0, 8)}
      </span>
    </div>
  );
}

type Candidates = {
  version: number;
  selected: string | null;
  live: string | null;
  candidates: { id: string; title: string }[];
};

function PendingSelection({ analysis, resyncToken }: { analysis: string; resyncToken: number }) {
  const t = useTranslations("Inbox.incomingSelection");
  const { accountRole } = useAuth();
  const canSelect = !!accountRole && accountRole !== "viewer";
  const [data, setData] = useState<Candidates | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<"conflict" | "failed" | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    async function refresh() {
      const { data, error } = await createClient().rpc("incoming_candidates", {
        p_analysis: analysis,
      });
      if (!active) return;
      setData(error ? null : data);
      setDraft("");
      if (error) setNotice("failed");
      else setNotice((n) => (n === "failed" ? null : n));
    }
    void refresh();
    return () => {
      active = false;
    };
  }, [analysis, revision, resyncToken]);

  async function save() {
    if (!draft || !data || saving) return;
    setSaving(true);
    const { error } = await createClient().rpc("select_incoming_candidate", {
      p_analysis: analysis,
      p_deal: draft,
      p_version: data.version,
    });
    setSaving(false);
    if (error && error.code !== "PT409") {
      setNotice("failed");
      return;
    }
    setNotice(error ? "conflict" : null);
    setDraft("");
    setRevision((r) => r + 1);
  }

  const current = data?.candidates.find((d) => d.id === data.live);
  return (
    <section className="bg-card space-y-2 border-b px-4 py-2 text-sm">
      <div className="flex items-center gap-2">
        <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-950">
          duplicate
        </span>
        <button
          type="button"
          className="text-primary text-xs underline"
          disabled={saving}
          onClick={() => {
            setNotice(null);
            setRevision((r) => r + 1);
          }}
        >
          {t("refresh")}
        </button>
      </div>
      {data?.selected && (
        <p role="status" className="break-words">
          {current ? t("pending") + " · " + current.title : t("unavailable")} #
          {data.selected.slice(0, 8)}
        </p>
      )}
      {data &&
        (data.candidates.length === 0 ? (
          <p>{t("empty")}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <select
              className="bg-background min-w-0 flex-1 basis-44 rounded border p-2"
              aria-label={t("choose")}
              value={draft}
              disabled={saving}
              onChange={(e) => {
                setDraft(e.target.value);
                setNotice(null);
              }}
            >
              <option value="">{t("choose")}</option>
              {data.candidates.map((deal) => (
                <option key={deal.id} value={deal.id}>
                  {deal.title} · #{deal.id.slice(0, 8)}
                </option>
              ))}
            </select>
            {canSelect && (
              <button
                type="button"
                onClick={save}
                disabled={saving || !draft || current?.id === draft}
                className="bg-primary text-primary-foreground rounded px-3 py-2 disabled:opacity-50"
              >
                {t("save")}
              </button>
            )}
          </div>
        ))}
      {notice && (
        <p role="alert" className="text-destructive">
          {t(notice)}
        </p>
      )}
    </section>
  );
}
