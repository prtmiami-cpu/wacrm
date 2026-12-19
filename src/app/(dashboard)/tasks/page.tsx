"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarDays, ChevronLeft, ChevronRight, List, Loader2 } from "lucide-react";
import { useCan } from "@/hooks/use-can";
import { useTasks } from "@/hooks/use-tasks";
import { groupTasks, sameLocalDay, weekDays, type TaskBucket } from "@/lib/tasks/buckets";
import { NewTaskForm } from "@/components/tasks/new-task-form";
import { TaskRow } from "@/components/tasks/task-row";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const BUCKETS: TaskBucket[] = ["overdue", "today", "upcoming", "done"];

export default function TasksPage() {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const canEdit = useCan("send-messages");
  const { tasks, members, reload, toggle, remove } = useTasks();
  const [view, setView] = useState<"list" | "week">("list");
  const [weekStart, setWeekStart] = useState(() => new Date());

  const names = useMemo(
    () => Object.fromEntries(members.map((m) => [m.user_id, m.full_name])),
    [members],
  );
  const grouped = useMemo(() => groupTasks(tasks ?? []), [tasks]);
  const days = useMemo(() => weekDays(weekStart), [weekStart]);

  const shiftWeek = (delta: number) =>
    setWeekStart((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta * 7));

  const row = (task: (typeof grouped)["today"][number], overdue = false) => (
    <TaskRow
      key={task.id}
      task={task}
      overdue={overdue}
      assigneeName={task.assigned_to ? names[task.assigned_to] : null}
      canEdit={canEdit}
      onToggle={toggle}
      onDelete={remove}
    />
  );

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex gap-1 rounded-lg border border-border p-1">
          <Button
            size="sm"
            variant={view === "list" ? "default" : "ghost"}
            onClick={() => setView("list")}
          >
            <List className="mr-1 h-4 w-4" />
            {t("viewList")}
          </Button>
          <Button
            size="sm"
            variant={view === "week" ? "default" : "ghost"}
            onClick={() => setView("week")}
          >
            <CalendarDays className="mr-1 h-4 w-4" />
            {t("viewWeek")}
          </Button>
        </div>
      </div>

      {canEdit && <NewTaskForm members={members} onCreated={reload} />}

      {tasks === null ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : view === "list" ? (
        tasks.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          BUCKETS.filter((b) => grouped[b].length > 0).map((bucket) => (
            <section key={bucket} className="flex flex-col gap-2">
              <h2
                className={cn(
                  "text-xs font-semibold uppercase tracking-wider",
                  bucket === "overdue" ? "text-red-400" : "text-muted-foreground",
                )}
              >
                {t(`bucket.${bucket}`)} ({grouped[bucket].length})
              </h2>
              <ul className="flex flex-col gap-2">
                {grouped[bucket].map((task) => row(task, bucket === "overdue"))}
              </ul>
            </section>
          ))
        )
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Button size="icon" variant="ghost" onClick={() => shiftWeek(-1)} aria-label={t("prevWeek")}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="outline" onClick={() => setWeekStart(new Date())}>
              {t("today")}
            </Button>
            <Button size="icon" variant="ghost" onClick={() => shiftWeek(1)} aria-label={t("nextWeek")}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-7">
            {days.map((day) => {
              const dayTasks = (tasks ?? [])
                .filter((task) => sameLocalDay(new Date(task.due_at), day))
                .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
              const isToday = sameLocalDay(day, new Date());
              return (
                <div
                  key={day.toISOString()}
                  className={cn(
                    "flex min-h-32 flex-col gap-2 rounded-lg border border-border/50 p-2",
                    isToday && "border-primary/50 bg-primary/5",
                  )}
                >
                  <p className="text-xs font-semibold capitalize text-muted-foreground">
                    {day.toLocaleDateString(locale, { weekday: "short", day: "2-digit", month: "2-digit" })}
                  </p>
                  {dayTasks.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => toggle(task)}
                      title={task.done_at ? t("markOpen") : t("markDone")}
                      className={cn(
                        "rounded bg-muted px-2 py-1 text-left text-xs text-foreground",
                        task.done_at && "text-muted-foreground line-through",
                      )}
                    >
                      {new Date(task.due_at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}{" "}
                      {task.title}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
