import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useTaskRecords } from "@/hooks/queries/app-record/use-app-record";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { cn } from "@/lib/cn";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";

/**
 * The task sidebar's "Linked records": app records (quality issues, orders,
 * gauges, ...) this task is linked to. It asks nothing while no app is on,
 * and hides itself while the task has no readable linked record.
 */
export default function TaskLinkedRecords({
  task,
  layout,
  workspaceId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const { enabledKeys } = useWorkspaceApps(workspaceId);
  const anyApp = enabledKeys.length > 0;
  const { data, isError } = useTaskRecords(workspaceId, task.id, anyApp);
  const records = data?.records ?? [];
  if (!anyApp || (records.length === 0 && !isError)) return null;

  // The properties sidebar labels the row ("Linked records"); the list
  // takes the value column, one record per line.
  return isError ? (
    <span role="alert" className="ps-1.5 text-destructive-foreground text-xs">
      {t("records:taskRecords.loadError")}
    </span>
  ) : (
    <ul
      aria-label={t("records:taskRecords.title")}
      className={cn(
        "flex min-w-0 flex-col gap-1 ps-1.5",
        layout === "row" && "w-full",
      )}
    >
      {records.map((record) => (
        <li key={`${record.recordType}:${record.id}`} className="min-w-0">
          <Link
            to={`/dashboard/workspace/${workspaceId}/${record.path}`}
            className={cn(
              "block truncate rounded-sm text-[13px] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              record.archived && "text-muted-foreground line-through",
            )}
          >
            {record.number ? (
              <span className="font-mono text-[11px] text-muted-foreground">
                {record.number}{" "}
              </span>
            ) : null}
            {record.title}
          </Link>
        </li>
      ))}
    </ul>
  );
}
