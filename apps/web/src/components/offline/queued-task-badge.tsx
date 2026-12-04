import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isQueuedTask } from "@/lib/offline-tasks/optimistic";

/** On a card: this task was created offline and hasn't synced yet. */
export function QueuedTaskBadge({ task }: { task: { id: string } }) {
  const { t } = useTranslation();
  if (!isQueuedTask(task)) return null;
  return (
    <span className="mb-1 inline-flex h-5 items-center gap-1 rounded border border-dashed px-1.5 font-medium text-[10px] text-muted-foreground">
      <Clock aria-hidden className="size-3" />
      {t("offline:outbox.states.waiting")}
    </span>
  );
}
