import { useNavigate } from "@tanstack/react-router";
import { ListChecks } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import AssigneeAvatarStack from "@/components/task/assignee-avatar-stack";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useQualityActions } from "@/hooks/queries/quality/use-quality";
import {
  ACTION_KINDS,
  type ActionKind,
  useQualityLabels,
} from "./quality-labels";
import { FilterSelect, ListRow, ListToolbar } from "./quality-list";
import {
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "./quality-states";
import { ActionDue, MetaLine } from "./quality-ui";

const ALL = "all";
type State = "open" | "done" | "all";

/** CAPA actions across every NCR the caller can see. */
export function ActionsTab({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useQualityLabels();
  const [state, setState] = useState<State>("open");
  const [kind, setKind] = useState<ActionKind | typeof ALL>(ALL);
  const [owner, setOwner] = useState<"me" | typeof ALL>(ALL);
  const actions = useQualityActions(workspaceId, {
    state,
    ...(kind !== ALL ? { kind } : {}),
    ...(owner !== ALL ? { assigneeId: owner } : {}),
    limit: "100",
  });
  const rows = actions.data?.actions ?? [];
  const filtered = state !== "open" || kind !== ALL || owner !== ALL;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <FilterSelect
          label={t("quality:actions.assigneeFilter")}
          value={owner}
          onChange={setOwner}
          options={[
            { value: ALL, label: t("quality:actions.assigneeAll") },
            { value: "me", label: t("quality:actions.assigneeMe") },
          ]}
        />
        <FilterSelect<State>
          label={t("quality:actions.stateFilter")}
          value={state}
          onChange={setState}
          options={[
            { value: "open", label: t("quality:actions.stateOpen") },
            { value: "done", label: t("quality:actions.stateDone") },
            { value: "all", label: t("quality:actions.stateAll") },
          ]}
        />
        <FilterSelect<ActionKind | typeof ALL>
          label={t("quality:actions.kindFilter")}
          value={kind}
          onChange={setKind}
          options={[
            { value: ALL, label: t("quality:actions.kindAll") },
            ...ACTION_KINDS.map((value) => ({
              value,
              label: labels.actionKind[value],
            })),
          ]}
        />
      </ListToolbar>
      {actions.isPending ? (
        <QualityRowsSkeleton />
      ) : actions.isError ? (
        <QualityLoadError onRetry={() => void actions.refetch()} />
      ) : rows.length === 0 ? (
        <QualityEmpty
          icon={<ListChecks aria-hidden />}
          title={t("quality:actions.listEmptyTitle")}
          description={t("quality:actions.listEmptyDescription")}
          action={
            filtered ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setState("open");
                  setKind(ALL);
                  setOwner(ALL);
                }}
              >
                {t("quality:list.clearFilters")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul aria-label={t("quality:tabs.actions")}>
          {rows.map((action) => (
            <li key={action.taskId}>
              <ListRow
                onClick={() =>
                  void navigate({
                    to: "/dashboard/workspace/$workspaceId/quality/issues/$issueId",
                    params: { workspaceId, issueId: action.issue.id },
                  })
                }
                number={action.issue.number}
                title={action.title}
                muted={action.done || action.cancelled}
                meta={
                  <>
                    <Badge variant="outline">
                      {labels.actionKind[action.kind]}
                    </Badge>
                    <MetaLine
                      parts={[
                        <span key="key" className="font-mono text-[11px]">
                          {action.key}
                        </span>,
                        <ActionDue
                          key="due"
                          done={action.done}
                          cancelled={action.cancelled}
                          dueDate={action.dueDate}
                          dateText={shortDate(action.dueDate, i18n.language)}
                        />,
                      ]}
                    />
                    <AssigneeAvatarStack
                      assignees={action.assignees}
                      size="sm"
                      max={2}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
