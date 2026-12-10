import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { useItemWhereUsed } from "@/hooks/queries/item-method/use-item-methods";
import {
  itemCode,
  MethodLoadError,
  MethodRowsSkeleton,
  type MethodStatus,
  MethodStatusBadge,
} from "./item-method-ui";

function Group({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string;
  count: number;
  children: ReactNode;
}) {
  if (count === 0) return null;
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5">
      <h3 id={id} className="font-medium text-muted-foreground text-xs">
        {title} <span className="tabular-nums">({count})</span>
      </h3>
      <SectionList>{children}</SectionList>
    </section>
  );
}

const ROW =
  "flex min-h-10 flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-sm pointer-coarse:min-h-11";

/**
 * "Where it is used": parent BOMs, operations that need it as a tool,
 * linked tasks and their projects, inspection checklists and open change
 * requests. Tasks in projects hidden from the reader never come back.
 */
export function WhereUsedList({
  workspaceId,
  itemId,
  onOpenItem,
}: {
  workspaceId: string;
  itemId: string;
  onOpenItem?: (itemId: string) => void;
}) {
  const { t } = useTranslation();
  const { data, isPending, isError, refetch } = useItemWhereUsed(
    workspaceId,
    itemId,
  );
  const stage: Record<string, string> = {
    draft: t("itemMethods:changeStage.draft"),
    in_review: t("itemMethods:changeStage.in_review"),
    approved: t("itemMethods:changeStage.approved"),
    released: t("itemMethods:changeStage.released"),
    cancelled: t("itemMethods:changeStage.cancelled"),
  };
  if (isPending) return <MethodRowsSkeleton rows={4} />;
  if (isError) return <MethodLoadError onRetry={() => void refetch()} />;

  const total =
    data.parents.length +
    data.tools.length +
    data.tasks.length +
    data.inspectionChecklists.length +
    data.changeRequests.length;
  if (total === 0) {
    return <SectionEmpty>{t("itemMethods:usedIn.empty")}</SectionEmpty>;
  }

  const itemLink = (item: {
    id: string;
    number: string;
    revision: string;
    name: string;
  }) =>
    onOpenItem ? (
      <button
        type="button"
        className="min-w-0 text-start underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => onOpenItem(item.id)}
      >
        <span className="me-2 font-mono text-muted-foreground text-xs">
          {itemCode(item)}
        </span>
        {item.name}
      </button>
    ) : (
      <span className="min-w-0">
        <span className="me-2 font-mono text-muted-foreground text-xs">
          {itemCode(item)}
        </span>
        {item.name}
      </span>
    );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Group
        id={`used-in-parents-${itemId}`}
        title={t("itemMethods:usedIn.parents")}
        count={data.parents.length}
      >
        {data.parents.map((parent) => (
          <li key={parent.lineId} className={ROW}>
            {itemLink(parent.item)}
            <span className="text-muted-foreground text-xs">
              {t("itemMethods:usedIn.versionQuantity", {
                version: parent.method.version,
                quantity: parent.quantity,
              })}
            </span>
            <MethodStatusBadge status={parent.method.status as MethodStatus} />
            {parent.changeRequest && (
              <Badge variant="info" size="sm">
                {t("itemMethods:editor.changeRequest", {
                  number: parent.changeRequest.number,
                })}
              </Badge>
            )}
          </li>
        ))}
      </Group>
      <Group
        id={`used-in-tools-${itemId}`}
        title={t("itemMethods:usedIn.tools")}
        count={data.tools.length}
      >
        {data.tools.map((tool) => (
          <li key={`${tool.operationId}-${tool.method.id}`} className={ROW}>
            {itemLink(tool.item)}
            <span className="text-muted-foreground text-xs">
              {tool.operationName}
            </span>
          </li>
        ))}
      </Group>
      <Group
        id={`used-in-tasks-${itemId}`}
        title={t("itemMethods:usedIn.tasks")}
        count={data.tasks.length}
      >
        {data.tasks.map((task) => (
          <li key={task.taskId} className={ROW}>
            <Link
              to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
              params={{
                workspaceId,
                projectId: task.projectId,
                taskId: task.taskId,
              }}
              className="min-w-0 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="me-2 font-mono text-muted-foreground text-xs">
                {task.key}
              </span>
              {task.title}
            </Link>
            <span className="text-muted-foreground text-xs">
              {task.projectName}
              {task.statusName ? ` · ${task.statusName}` : ""}
            </span>
            {task.archived && (
              <Badge variant="secondary" size="sm">
                {t("itemMethods:usedIn.archived")}
              </Badge>
            )}
          </li>
        ))}
      </Group>
      <Group
        id={`used-in-checklists-${itemId}`}
        title={t("itemMethods:usedIn.checklists")}
        count={data.inspectionChecklists.length}
      >
        {data.inspectionChecklists.map((checklist) => (
          <li key={checklist.id} className={ROW}>
            <span className="min-w-0">{checklist.name}</span>
            {checklist.archived && (
              <Badge variant="secondary" size="sm">
                {t("itemMethods:usedIn.archived")}
              </Badge>
            )}
          </li>
        ))}
      </Group>
      <Group
        id={`used-in-changes-${itemId}`}
        title={t("itemMethods:usedIn.changes")}
        count={data.changeRequests.length}
      >
        {data.changeRequests.map((change) => (
          <li key={change.id} className={ROW}>
            {change.projectId ? (
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: change.projectId,
                  taskId: change.taskId,
                }}
                className="font-mono text-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                {change.number}
              </Link>
            ) : (
              <span className="font-mono text-sm">{change.number}</span>
            )}
            <Badge variant="outline" size="sm">
              {stage[change.stage] ?? change.stage}
            </Badge>
          </li>
        ))}
      </Group>
      {data.truncated && (
        <p role="note" className="text-muted-foreground text-xs">
          {t("itemMethods:usedIn.truncated")}
        </p>
      )}
    </div>
  );
}
