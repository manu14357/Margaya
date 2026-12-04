import { Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMyApprovals } from "@/hooks/queries/task-approval/use-task-approvals";
import { formatDateShort } from "@/lib/format";

type Filter = "awaiting" | "requested";

/**
 * Your work's Approvals tab: requests waiting for my decision (by default)
 * or the open ones I asked for. Restricted projects I can't see stay out.
 */
export default function MyApprovalsList({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Filter>("awaiting");
  const { data = [], isLoading } = useMyApprovals(workspaceId, filter);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6">
      <ToggleGroup
        value={[filter]}
        onValueChange={(value) => {
          const next = value[0];
          if (next === "awaiting" || next === "requested") setFilter(next);
        }}
        aria-label={t("approvals:mine.filterLabel")}
        variant="outline"
        size="sm"
      >
        <ToggleGroupItem value="awaiting">
          {t("approvals:mine.awaiting")}
        </ToggleGroupItem>
        <ToggleGroupItem value="requested">
          {t("approvals:mine.requested")}
        </ToggleGroupItem>
      </ToggleGroup>

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : data.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground">
          <ShieldCheck className="size-8" aria-hidden />
          <p className="text-sm">
            {filter === "awaiting"
              ? t("approvals:mine.emptyAwaiting")
              : t("approvals:mine.emptyRequested")}
          </p>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.map((row) => (
            <li key={row.requestId}>
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: row.projectId,
                  taskId: row.taskId,
                }}
                className="block space-y-1 px-4 py-3 hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none"
              >
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {row.taskKey}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-sm">
                    {row.taskTitle}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {formatDateShort(row.createdAt)}
                  </span>
                </div>
                <p className="line-clamp-2 text-muted-foreground text-sm">
                  {row.reason}
                </p>
                <p className="text-muted-foreground text-xs">
                  {[
                    row.projectName,
                    row.requestedByName
                      ? t("approvals:mine.requestedBy", {
                          name: row.requestedByName,
                        })
                      : null,
                    t("approvals:record.progress", {
                      approved: row.approvedCount,
                      required: row.requiredCount,
                    }),
                    filter === "awaiting" && !row.isTurn
                      ? t("approvals:record.notYet")
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
