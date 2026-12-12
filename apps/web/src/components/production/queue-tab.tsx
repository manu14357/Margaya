import { Link } from "@tanstack/react-router";
import { HardHat, ListOrdered, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { inventoryErrorText } from "@/components/inventory/count-errors";
import { MachineStateBadge } from "@/components/maintenance/machine-state";
import {
  DownBadge,
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListToolbar,
  LoadError,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type { FloorCard, FloorWorkCenter } from "@/fetchers/production/floor";
import {
  useDispatchOperation,
  useMoveQueueCard,
} from "@/hooks/mutations/production/use-floor-mutations";
import {
  useFloorQueue,
  useFloorWorkCenters,
} from "@/hooks/queries/production/use-floor";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { useDescribeFloorProblem } from "./floor-ui";
import { QueueBoard, type QueueColumn } from "./queue-board";
import type { Plan } from "./queue-card";
import { useOperationStatusLabels } from "./status";

const STATUSES = ["waiting", "ready", "in_progress", "paused"] as const;
const NONE = "none";

/** A column for every work center, and one for work that has none yet. */
function centerColumns(
  cards: readonly FloorCard[],
  centers: readonly FloorWorkCenter[],
  noneName: string,
  badge: (center: FloorWorkCenter) => React.ReactNode,
): QueueColumn[] {
  const columns = new Map<string, QueueColumn>(
    centers.map((center) => [
      center.id,
      { id: center.id, name: center.name, badge: badge(center), cards: [] },
    ]),
  );
  for (const card of cards) {
    const id = card.workCenter?.id ?? NONE;
    let column = columns.get(id);
    if (!column) {
      // Work left at a work center that is no longer active.
      column = { id, name: card.workCenter?.name ?? noneName, cards: [] };
      columns.set(id, column);
    }
    column.cards.push(card);
  }
  const none = columns.get(NONE);
  columns.delete(NONE);
  return none ? [none, ...columns.values()] : [...columns.values()];
}

/** What waits at each work center, in the order it will be done. */
export function QueueTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { canReportWorkOrders, canUpdateWorkOrders } = useWorkspacePermission();
  const statusLabels = useOperationStatusLabels();
  const describe = useDescribeFloorProblem();
  const { data: projects } = useGetProjects({ workspaceId });
  const { data: users } = useGetActiveWorkspaceUsers(workspaceId);
  const centers = useFloorWorkCenters(workspaceId);
  const dispatch = useDispatchOperation(workspaceId);
  const moveCard = useMoveQueueCard(workspaceId);
  const [text, setText] = useState(search.q ?? "");
  const byStatus = search.view === "status";
  // The address has no key for a person of its own; "kind" is free here.
  const who = search.kind;

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  const queue = useFloorQueue(workspaceId, {
    ...(search.q ? { q: search.q } : {}),
    ...(who ? { assigneeId: who === "nobody" ? NONE : who } : {}),
    ...(search.projectId ? { projectId: search.projectId } : {}),
  });
  const filtered = Boolean(search.q || who || search.projectId);
  const clear = () => {
    setText("");
    onSearchChange({ q: "", kind: "", projectId: "", siteId: "" });
  };

  const allCenters = centers.data?.workCenters ?? [];
  const sites = [
    ...new Map(
      allCenters.flatMap(({ site }) => (site ? [[site.id, site]] : [])),
    ).values(),
  ];
  const siteId = sites.some((site) => site.id === search.siteId)
    ? search.siteId
    : undefined;
  const shownCenters = siteId
    ? allCenters.filter((center) => center.site?.id === siteId)
    : allCenters;
  const all = queue.data?.cards ?? [];
  const cards = siteId
    ? all.filter((card) =>
        shownCenters.some((center) => center.id === card.workCenter?.id),
      )
    : all;

  const plan: Plan = (card, change) =>
    dispatch.mutate(
      { operationId: card.id, ...change },
      {
        onError: (error) => {
          const refusal = readPreflight(error);
          toast.error(
            refusal
              ? refusal.problems.map(describe).join(" ")
              : inventoryErrorText(error, t("production:queue.moveFailed")),
          );
        },
      },
    );

  const move = (card: FloorCard, status: string) => {
    if (status !== "in_progress" && status !== "paused") {
      toast.error(
        t("production:queue.statusMove.refused", {
          name: card.name,
          status: statusLabels[status as (typeof STATUSES)[number]] ?? status,
          running: statusLabels.in_progress,
          paused: statusLabels.paused,
        }),
      );
      return;
    }
    moveCard.mutate(
      { operationId: card.id, to: status },
      {
        onSuccess: () =>
          toast.success(
            status === "in_progress"
              ? t("production:queue.statusMove.started", { name: card.name })
              : t("production:queue.statusMove.paused", { name: card.name }),
          ),
        onError: (error) => {
          const refusal = readPreflight(error);
          toast.error(
            refusal
              ? refusal.problems.map(describe).join(" ")
              : inventoryErrorText(error, t("production:queue.moveFailed")),
          );
        },
      },
    );
  };

  const groups = byStatus
    ? STATUSES.map((status) => ({
        id: status,
        name: statusLabels[status],
        cards: cards.filter((card) => card.status === status),
      }))
    : centerColumns(
        cards,
        shownCenters,
        t("production:queue.noWorkCenter"),
        (center) =>
          center.down ? (
            <DownBadge down />
          ) : center.maintained ? (
            <Badge variant="warning">
              {t("production:floor.station.maintained")}
            </Badge>
          ) : center.machine ? (
            <MachineStateBadge state={center.machine.state} />
          ) : undefined,
      );
  // A search shows what it found side by side, not empty columns between.
  const columns = search.q
    ? groups.filter((column) => column.cards.length > 0)
    : groups;

  let body: React.ReactNode;
  if (queue.isError || centers.isError) {
    body = (
      <LoadError
        onRetry={() => {
          void queue.refetch();
          void centers.refetch();
        }}
      />
    );
  } else if (queue.isPending || centers.isPending) {
    body = <RowsSkeleton />;
  } else if (cards.length === 0 && (filtered || siteId)) {
    body = (
      <EmptyState
        icon={<SearchX aria-hidden />}
        title={t("production:queue.noMatch.title")}
        description={t("production:queue.noMatch.description")}
        action={
          <Button variant="outline" size="sm" onClick={clear}>
            {t("production:queue.clear")}
          </Button>
        }
      />
    );
  } else if (cards.length === 0) {
    body = (
      <EmptyState
        icon={<ListOrdered aria-hidden />}
        title={t("production:queue.empty.title")}
        description={t("production:queue.empty.description")}
      />
    );
  } else {
    body = (
      <>
        {(queue.data?.total ?? 0) > all.length && (
          <p
            role="status"
            className="border-border/80 border-b px-3 py-2 text-muted-foreground text-sm sm:px-4"
          >
            {t("production:queue.cut", {
              shown: all.length,
              total: queue.data?.total,
            })}
          </p>
        )}
        <QueueBoard
          workspaceId={workspaceId}
          label={t("production:queue.label")}
          columns={columns}
          workCenters={allCenters}
          queues={!byStatus}
          onPlan={canUpdateWorkOrders() ? plan : undefined}
          onMove={canReportWorkOrders() ? move : undefined}
        />
      </>
    );
  }

  return (
    <>
      <PageActions>
        <HeaderAction
          icon={HardHat}
          label={t("production:pages.floor")}
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/production/floor"
              params={{ workspaceId }}
            />
          }
        />
      </PageActions>
      <ListToolbar
        trailing={
          <ToggleGroup
            size="sm"
            variant="outline"
            aria-label={t("production:queue.groupBy")}
            value={[byStatus ? "status" : "center"]}
            onValueChange={([next]) => {
              if (next) {
                onSearchChange({ view: next === "status" ? "status" : "" });
              }
            }}
          >
            <Toggle value="center" className="px-2 text-xs">
              {t("production:queue.byCenter")}
            </Toggle>
            <Toggle value="status" className="px-2 text-xs">
              {t("production:queue.byStatus")}
            </Toggle>
          </ToggleGroup>
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("production:queue.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("production:floor.details.assignee")}
          noneLabel={t("production:queue.anyone")}
          value={who ?? null}
          onChange={(value) => onSearchChange({ kind: value ?? "" })}
          options={[
            { value: "me", label: t("production:queue.mine") },
            // "none" is the select's own word for no filter.
            { value: "nobody", label: t("production:queue.nobody") },
            ...(users?.members ?? [])
              .filter((member) => member.userId !== user?.id)
              .map((member) => ({
                value: member.userId,
                label: member.user?.name || member.user?.email || member.userId,
              })),
          ]}
        />
        {(projects?.length ?? 0) > 1 && (
          <OptionSelect
            size="sm"
            className={FILTER_SELECT}
            label={t("production:orders.fields.project")}
            noneLabel={t("production:orders.list.anyProject")}
            value={search.projectId ?? null}
            onChange={(value) => onSearchChange({ projectId: value ?? "" })}
            options={(projects ?? []).map((project) => ({
              value: project.id,
              label: project.name,
            }))}
          />
        )}
        {sites.length > 1 && (
          <OptionSelect
            size="sm"
            className={FILTER_SELECT}
            label={t("production:orders.fields.site")}
            noneLabel={t("production:orders.list.anySite")}
            value={siteId ?? null}
            onChange={(value) => onSearchChange({ siteId: value ?? "" })}
            options={sites.map((site) => ({
              value: site.id,
              label: site.name,
            }))}
          />
        )}
      </ListToolbar>
      {body}
    </>
  );
}
