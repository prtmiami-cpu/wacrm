"use client";

import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { formatDistanceToNow } from "date-fns";
import { getDateLocale } from "@/i18n/date-locale";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";

interface ConversationSummaryProps {
  conversationId: string;
  summary?: string | null;
  summarizedAt?: string | null;
}

/** "Summarize with AI" box in the inbox contact panel (migration 073). */
export function ConversationSummary({ conversationId, summary, summarizedAt }: ConversationSummaryProps) {
  const t = useTranslations("Inbox.summary");
  const dateLocale = getDateLocale(useLocale());
  const canRun = useCan("send-messages");
  const [state, setState] = useState<{ id: string; text: string; at: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // A fresh result for this conversation wins over the stored copy.
  const text = state?.id === conversationId ? state.text : summary ?? null;
  const at = state?.id === conversationId ? state.at : summarizedAt ?? null;

  async function run() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/ai/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversation_id: conversationId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(
          data.code === "ai_not_configured"
            ? t("notConfigured")
            : data.code === "no_messages"
              ? t("noMessages")
              : (data.error ?? t("failed")),
        );
        return;
      }
      setState({ id: conversationId, text: data.summary, at: data.summarized_at });
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 rounded-lg border border-border bg-muted/50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          <Sparkles className="h-3 w-3" />
          {t("title")}
        </p>
        {canRun && (
          <Button size="sm" variant="ghost" onClick={run} disabled={busy} className="h-7 px-2 text-xs">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : text ? t("refresh") : t("run")}
          </Button>
        )}
      </div>
      {text ? (
        <>
          <p className="whitespace-pre-line text-sm text-foreground">{text}</p>
          {at && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              {t("updated", { when: formatDistanceToNow(new Date(at), { addSuffix: true, locale: dateLocale }) })}
            </p>
          )}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t("empty")}</p>
      )}
    </div>
  );
}
