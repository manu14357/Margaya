import { useTranslation } from "react-i18next";
import { localRef } from "@/lib/offline-tasks/outbox";
import { useOfflineTasks } from "@/lib/offline-tasks/runtime";
import { OutboxKindLabel, OutboxStateBadge } from "./outbox-panel";

/**
 * Under a task's comment box: the changes to this task still in the
 * outbox (comments, photos, moves), each with its sync state, so work done
 * offline is visible where it was done. Nothing renders once they synced.
 */
export function QueuedTaskChanges({ taskId }: { taskId: string }) {
  const { t } = useTranslation();
  const { items } = useOfflineTasks();
  const mine = items.filter(
    (item) =>
      item.state !== "synced" &&
      (item.taskId === taskId ||
        (item.kind === "task.create" && localRef(item.id) === taskId)),
  );
  if (mine.length === 0) return null;
  return (
    <section
      className="mt-2 space-y-1.5"
      aria-label={t("offline:taskChanges.title")}
    >
      <h3 className="font-medium text-muted-foreground text-xs">
        {t("offline:taskChanges.title")}
      </h3>
      <ul className="space-y-1.5">
        {mine.map((item) => (
          <li
            key={item.id}
            className="flex items-start gap-2 rounded-md border border-dashed px-2.5 py-2 text-sm"
          >
            <div className="min-w-0 flex-1">
              <p className="text-muted-foreground text-xs">
                <OutboxKindLabel kind={item.kind} />
              </p>
              <p className="line-clamp-3 whitespace-pre-wrap break-words">
                {item.summary}
              </p>
              {item.state === "attention" && item.error?.message && (
                <p className="mt-1 text-warning-foreground text-xs">
                  {t("offline:outbox.serverSaid", {
                    reason: item.error.message,
                  })}
                </p>
              )}
            </div>
            <OutboxStateBadge state={item.state} />
          </li>
        ))}
      </ul>
    </section>
  );
}
