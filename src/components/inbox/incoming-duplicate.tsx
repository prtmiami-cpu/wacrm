"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";

type Reference = { target_deal_id: string; target: { title: string } };

export function IncomingDuplicate({
  conversationId, resyncToken, hasInbound,
}: {
  conversationId: string;
  resyncToken: number;
  hasInbound: boolean;
}) {
  const t = useTranslations("Inbox.messageThread");
  const [reference, setReference] = useState<Reference | null>(null);

  // A primeira mensagem pode chegar com o chat aberto. O INSERT e a análise
  // ficam visíveis juntos após o commit. As demais mensagens não exigem consulta.
  useEffect(() => {
    let active = true;
    const query = createClient()
      .from("incoming_analyses")
      .select("target_deal_id,target:deals!analysis_target(title)")
      .eq("conversation_id", conversationId)
      .eq("duplicate", true)
      .order("cycle", { ascending: false })
      .limit(1)
      .maybeSingle<Reference>();
    void query.then(({ data }) => {
      if (active) setReference(data);
    });
    return () => { active = false; };
  }, [conversationId, resyncToken, hasInbound]);

  if (!reference?.target || !reference.target_deal_id) return null;
  return (
    <div role="status" className="flex items-center gap-2 border-b bg-card px-4 py-2 text-sm">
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
