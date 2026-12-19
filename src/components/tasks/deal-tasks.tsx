"use client";

import { useTranslations } from "next-intl";
import { useCan } from "@/hooks/use-can";
import { useTasks } from "@/hooks/use-tasks";
import { taskBucket } from "@/lib/tasks/buckets";
import { NewTaskForm } from "./new-task-form";
import { TaskRow } from "./task-row";

/** Tasks tied to one deal, inside the deal sheet. */
export function DealTasks({ dealId, contactId }: { dealId: string; contactId: string | null }) {
  const t = useTranslations("Tasks");
  const canEdit = useCan("send-messages");
  const { tasks, members, reload, toggle, remove } = useTasks({ dealId });
  const names = Object.fromEntries(members.map((m) => [m.user_id, m.full_name]));
  const now = new Date();

  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/50 p-3">
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
        {t("dealTasks")}
      </p>
      {canEdit && (
        <NewTaskForm members={members} dealId={dealId} contactId={contactId} onCreated={reload} />
      )}
      <ul className="flex flex-col gap-2">
        {(tasks ?? []).map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            overdue={taskBucket(task, now) === "overdue"}
            assigneeName={task.assigned_to ? names[task.assigned_to] : null}
            canEdit={canEdit}
            onToggle={toggle}
            onDelete={remove}
          />
        ))}
      </ul>
    </div>
  );
}
