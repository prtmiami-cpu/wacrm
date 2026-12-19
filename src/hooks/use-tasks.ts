"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import type { Task } from "@/types";
import type { MemberOption } from "@/components/tasks/new-task-form";

/**
 * Loads the account's tasks (optionally only one deal's) and its
 * members, keeps them live through Supabase Realtime, and exposes
 * toggle/delete actions.
 */
export function useTasks(filter?: { dealId?: string | null }) {
  const t = useTranslations("Tasks");
  const { accountId } = useAuth();
  const dealId = filter?.dealId ?? null;
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [members, setMembers] = useState<MemberOption[]>([]);

  const load = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    let query = supabase
      .from("tasks")
      .select("*")
      .eq("account_id", accountId)
      .order("due_at", { ascending: true })
      .limit(500);
    if (dealId) query = query.eq("deal_id", dealId);
    const [{ data, error }, { data: people }] = await Promise.all([
      query,
      supabase
        .from("profiles")
        .select("user_id, full_name")
        .eq("account_id", accountId)
        .order("full_name"),
    ]);
    if (error) {
      toast.error(t("toastFailedLoad"));
      setTasks([]);
      return;
    }
    setTasks((data ?? []) as Task[]);
    setMembers((people ?? []) as MemberOption[]);
  }, [accountId, dealId, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
    if (!accountId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`tasks:${accountId}:${dealId ?? "all"}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tasks", filter: `account_id=eq.${accountId}` },
        () => void load(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [accountId, dealId, load]);

  const toggle = useCallback(
    async (task: Task) => {
      const done_at = task.done_at ? null : new Date().toISOString();
      setTasks((prev) => prev?.map((x) => (x.id === task.id ? { ...x, done_at } : x)) ?? prev);
      const { error } = await createClient().from("tasks").update({ done_at }).eq("id", task.id);
      if (error) {
        toast.error(t("toastFailedUpdate"));
        void load();
      }
    },
    [load, t],
  );

  const remove = useCallback(
    async (task: Task) => {
      setTasks((prev) => prev?.filter((x) => x.id !== task.id) ?? prev);
      const { error } = await createClient().from("tasks").delete().eq("id", task.id);
      if (error) {
        toast.error(t("toastFailedDelete"));
        void load();
      }
    },
    [load, t],
  );

  return { tasks, members, reload: load, toggle, remove };
}
