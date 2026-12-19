"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { format } from "date-fns";
import { Loader2, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { getDateLocale } from "@/i18n/date-locale";
import {
  TEAM_CHAT_PAGE_SIZE,
  TEAM_MESSAGE_MAX_LENGTH,
  canDeleteTeamMessage,
  removeTeamMessage,
  upsertTeamMessage,
  validateTeamMessage,
  type TeamMessage,
} from "@/lib/team-chat/messages";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export default function TeamChatPage() {
  const t = useTranslations("TeamChat");
  const dateLocale = getDateLocale(useLocale());
  const { accountId, accountRole, user } = useAuth();
  const userId = user?.id ?? null;
  const [messages, setMessages] = useState<TeamMessage[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    const [{ data, error }, { data: members }] = await Promise.all([
      supabase
        .from("team_messages")
        .select("id, account_id, author_id, body, created_at")
        .eq("account_id", accountId)
        .order("created_at", { ascending: false })
        .limit(TEAM_CHAT_PAGE_SIZE),
      supabase.from("profiles").select("user_id, full_name").eq("account_id", accountId),
    ]);
    if (error) {
      toast.error(t("loadFailed"));
      setMessages([]);
      return;
    }
    setMessages(((data ?? []) as TeamMessage[]).reverse());
    setNames(
      Object.fromEntries(
        ((members ?? []) as { user_id: string; full_name: string | null }[]).map((m) => [
          m.user_id,
          m.full_name || "—",
        ]),
      ),
    );
  }, [accountId, t]);

  useEffect(() => {
    // Initial fetch; setState happens after the await inside load().
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    if (!accountId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`team-chat:${accountId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "team_messages", filter: `account_id=eq.${accountId}` },
        (payload) =>
          setMessages((prev) => upsertTeamMessage(prev ?? [], payload.new as TeamMessage, accountId)),
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "team_messages", filter: `account_id=eq.${accountId}` },
        (payload) =>
          setMessages((prev) => removeTeamMessage(prev ?? [], (payload.old as Partial<TeamMessage>).id)),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [accountId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages?.length]);

  async function send() {
    if (!accountId) return;
    const v = validateTeamMessage(draft);
    if (!v.ok) {
      if (v.reason === "too_long") toast.error(t("tooLong", { max: TEAM_MESSAGE_MAX_LENGTH }));
      return;
    }
    setSending(true);
    const { data, error } = await createClient()
      .from("team_messages")
      .insert({ account_id: accountId, body: v.body })
      .select("id, account_id, author_id, body, created_at")
      .single();
    setSending(false);
    if (error || !data) {
      toast.error(t("sendFailed"));
      return;
    }
    setDraft("");
    setMessages((prev) => upsertTeamMessage(prev ?? [], data as TeamMessage, accountId));
  }

  async function remove(id: string) {
    const { error } = await createClient().from("team_messages").delete().eq("id", id);
    if (error) {
      toast.error(t("deleteFailed"));
      return;
    }
    setMessages((prev) => removeTeamMessage(prev ?? [], id));
  }

  return (
    <div className="flex h-[calc(100vh-10rem)] flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto rounded-xl border border-border bg-card p-4">
        {messages === null ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : messages.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          messages.map((m) => {
            const mine = m.author_id === userId;
            return (
              <div key={m.id} className={cn("group flex", mine ? "justify-end" : "justify-start")}>
                <div
                  className={cn(
                    "max-w-[75%] rounded-lg px-3 py-2 text-sm",
                    mine ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
                  )}
                >
                  <div className="mb-0.5 flex items-center gap-2 text-xs opacity-75">
                    <span className="font-medium">{mine ? t("you") : names[m.author_id] ?? "—"}</span>
                    <time dateTime={m.created_at}>
                      {format(new Date(m.created_at), "Pp", { locale: dateLocale })}
                    </time>
                    {canDeleteTeamMessage(m, userId, accountRole) && (
                      <button
                        type="button"
                        onClick={() => remove(m.id)}
                        aria-label={t("delete")}
                        className="opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={t("placeholder")}
          aria-label={t("placeholder")}
          maxLength={TEAM_MESSAGE_MAX_LENGTH}
          rows={2}
          className="flex-1 resize-none"
        />
        <Button type="submit" disabled={sending || !draft.trim()} aria-label={t("send")}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </form>
    </div>
  );
}
