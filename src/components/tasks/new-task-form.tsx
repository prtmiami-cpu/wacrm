"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface MemberOption {
  user_id: string;
  full_name: string;
}

/** Local "YYYY-MM-DDTHH:mm" for <input type="datetime-local">, one hour from now. */
function defaultDue(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface NewTaskFormProps {
  members: MemberOption[];
  dealId?: string | null;
  contactId?: string | null;
  onCreated: () => void;
}

export function NewTaskForm({ members, dealId, contactId, onCreated }: NewTaskFormProps) {
  const t = useTranslations("Tasks");
  const { user, accountId } = useAuth();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState(defaultDue);
  const [assignee, setAssignee] = useState(user?.id ?? "");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!accountId || !title.trim() || !due) return;
    setSaving(true);
    const { error } = await createClient().from("tasks").insert({
      account_id: accountId,
      created_by: user?.id ?? null,
      assigned_to: assignee || null,
      deal_id: dealId ?? null,
      contact_id: contactId ?? null,
      title: title.trim(),
      due_at: new Date(due).toISOString(),
    });
    setSaving(false);
    if (error) {
      toast.error(t("toastFailedCreate"));
      return;
    }
    setTitle("");
    setDue(defaultDue());
    onCreated();
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={t("titlePlaceholder")}
        aria-label={t("titlePlaceholder")}
        maxLength={300}
        required
        className="flex-1 border-border bg-muted"
      />
      <Input
        type="datetime-local"
        value={due}
        onChange={(e) => setDue(e.target.value)}
        aria-label={t("dueLabel")}
        required
        className="border-border bg-muted sm:w-52"
      />
      <select
        value={assignee}
        onChange={(e) => setAssignee(e.target.value)}
        aria-label={t("assigneeLabel")}
        className="h-9 rounded-md border border-border bg-muted px-2 text-sm text-foreground sm:w-44"
      >
        <option value="">{t("unassigned")}</option>
        {members.map((m) => (
          <option key={m.user_id} value={m.user_id}>
            {m.full_name}
          </option>
        ))}
      </select>
      <Button type="submit" disabled={saving || !title.trim()}>
        {t("add")}
      </Button>
    </form>
  );
}
