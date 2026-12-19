"use client";

import { useLocale, useTranslations } from "next-intl";
import { Check, Trash2 } from "lucide-react";
import type { Task } from "@/types";
import { cn } from "@/lib/utils";

interface TaskRowProps {
  task: Task;
  assigneeName?: string | null;
  overdue?: boolean;
  canEdit: boolean;
  onToggle: (task: Task) => void;
  onDelete: (task: Task) => void;
}

export function TaskRow({ task, assigneeName, overdue, canEdit, onToggle, onDelete }: TaskRowProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const done = !!task.done_at;
  const due = new Date(task.due_at).toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <li className="flex items-center gap-3 rounded-lg border border-border/50 bg-muted/50 px-3 py-2">
      <button
        type="button"
        disabled={!canEdit}
        onClick={() => onToggle(task)}
        aria-label={done ? t("markOpen") : t("markDone")}
        className={cn(
          "flex h-5 w-5 shrink-0 items-center justify-center rounded border",
          done ? "border-primary bg-primary text-primary-foreground" : "border-border",
        )}
      >
        {done && <Check className="h-3 w-3" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-sm text-foreground", done && "text-muted-foreground line-through")}>
          {task.title}
        </p>
        <p className={cn("text-xs", overdue ? "text-red-400" : "text-muted-foreground")}>
          {due}
          {assigneeName ? ` · ${assigneeName}` : ""}
        </p>
      </div>
      {canEdit && (
        <button
          type="button"
          onClick={() => onDelete(task)}
          aria-label={t("delete")}
          className="text-muted-foreground hover:text-red-400"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}
    </li>
  );
}
