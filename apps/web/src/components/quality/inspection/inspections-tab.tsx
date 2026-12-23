import { useNavigate } from "@tanstack/react-router";
import { ClipboardCheck, ListChecks, Plus } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import { PageActions } from "@/components/common/page-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type {
  LotListQuery,
  PlanListQuery,
} from "@/fetchers/quality/inspection";
import {
  useInspectionLots,
  useInspectionPlans,
} from "@/hooks/queries/quality/use-inspection";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { DrawingsList } from "../../drawing/drawings-list";
import {
  FilterSelect,
  ListRow,
  ListToolbar,
  ToolbarSearch,
} from "../quality-list";
import {
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "../quality-states";
import { MetaLine } from "../quality-ui";
import {
  type LotSource,
  lotStatusVariant,
  PLAN_USAGES,
  type PlanUsage,
  planStatusVariant,
  useInspectionLabels,
} from "./inspection-labels";
import { NewPlanDialog } from "./new-plan-dialog";
import { OpenLotDialog } from "./open-lot-dialog";

const SEARCH_DEBOUNCE_MS = 250;
type View = "lots" | "plans" | "drawings";

/**
 * Inspections: the queue of inspection lots (goods in, operations,
 * finished orders and checks opened by hand), the plans they follow and the
 * drawings those come from.
 */
export function InspectionsTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>("lots");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timeout = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [search]);

  const head = (
    <>
      <ToggleGroup
        size="sm"
        variant="outline"
        aria-label={t("quality:inspection.view")}
        value={[view]}
        onValueChange={(values) => {
          const next = values[0];
          if (next === "lots" || next === "plans" || next === "drawings") {
            setView(next);
          }
        }}
      >
        <ToggleGroupItem value="lots">
          {t("quality:inspection.lots")}
        </ToggleGroupItem>
        <ToggleGroupItem value="plans">
          {t("quality:inspection.plans")}
        </ToggleGroupItem>
        <ToggleGroupItem value="drawings">
          {t("quality:drawings.title")}
        </ToggleGroupItem>
      </ToggleGroup>
      <ToolbarSearch
        value={search}
        onChange={setSearch}
        label={
          view === "lots"
            ? t("quality:lots.search")
            : view === "plans"
              ? t("quality:plans.search")
              : t("quality:drawings.search")
        }
      />
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {view === "lots" ? (
        <LotsList key="lots" workspaceId={workspaceId} q={q} head={head} />
      ) : view === "drawings" ? (
        <DrawingsList
          key="drawings"
          workspaceId={workspaceId}
          q={q}
          head={head}
        />
      ) : (
        <PlansList key="plans" workspaceId={workspaceId} q={q} head={head} />
      )}
    </div>
  );
}

type LotFilter = "open" | "decided" | "all";

type ListProps = { workspaceId: string; q: string; head: ReactNode };

/** The lot queue: the toolbar with its filters, then the rows. */
function LotsList({ workspaceId, q, head }: ListProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useInspectionLabels();
  const { canCreateQualityIssues, isCheckingPermissions } =
    useWorkspacePermission();
  const [status, setStatus] = useState<LotFilter>("open");
  const [source, setSource] = useState<LotSource | "all">("all");
  const [opening, setOpening] = useState(false);
  const query: LotListQuery = {
    status,
    ...(source !== "all" ? { source } : {}),
    ...(q ? { q } : {}),
  };
  const lots = useInspectionLots(workspaceId, query);
  const rows = lots.data?.lots ?? [];
  const filtered = Boolean(q || source !== "all" || status !== "open");
  const mayOpen = !isCheckingPermissions && canCreateQualityIssues();
  const open = (lotId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/quality/lots/$lotId",
      params: { workspaceId, lotId },
    });

  return (
    <>
      <ListToolbar>
        {head}
        <FilterSelect<LotFilter>
          label={t("quality:lots.statusFilter")}
          value={status}
          onChange={setStatus}
          options={[
            { value: "open", label: t("quality:lots.filter.open") },
            { value: "decided", label: t("quality:lots.filter.decided") },
            { value: "all", label: t("quality:lots.filter.all") },
          ]}
        />
        <FilterSelect<LotSource | "all">
          label={t("quality:lots.sourceFilter")}
          value={source}
          onChange={setSource}
          options={[
            { value: "all", label: t("quality:lots.filter.allSources") },
            { value: "receipt", label: labels.source.receipt },
            { value: "operation", label: labels.source.operation },
            { value: "final", label: labels.source.final },
            { value: "manual", label: labels.source.manual },
          ]}
        />
      </ListToolbar>
      {mayOpen && (
        <PageActions>
          <Button
            size="xs"
            className="gap-1"
            aria-label={t("quality:lots.open")}
            data-tip="page.primary"
            onClick={() => setOpening(true)}
          >
            <Plus aria-hidden className="size-3" />
            <TopBarLabel className="hidden sm:inline">
              {t("quality:lots.open")}
            </TopBarLabel>
          </Button>
        </PageActions>
      )}
      <div>
        {lots.isPending ? (
          <QualityRowsSkeleton />
        ) : lots.isError ? (
          lots.error instanceof HttpError && lots.error.status === 403 ? (
            <NoAccess />
          ) : (
            <QualityLoadError onRetry={() => void lots.refetch()} />
          )
        ) : rows.length === 0 ? (
          <QualityEmpty
            icon={<ClipboardCheck aria-hidden />}
            title={
              filtered
                ? t("quality:lots.emptyFilteredTitle")
                : t("quality:lots.emptyTitle")
            }
            description={
              filtered
                ? t("quality:lots.emptyFilteredDescription")
                : t("quality:lots.emptyDescription")
            }
          />
        ) : (
          <ul aria-label={t("quality:inspection.lots")}>
            {rows.map((lot) => (
              <li key={lot.id}>
                <ListRow
                  onClick={() => open(lot.id)}
                  number={lot.number}
                  muted={lot.status === "cancelled"}
                  title={
                    lot.item
                      ? `${lot.item.number} · ${lot.item.name}`
                      : (lot.plan?.name ?? lot.number)
                  }
                  meta={
                    <>
                      <Badge variant={lotStatusVariant(lot.status)}>
                        {labels.lotStatus[lot.status]}
                      </Badge>
                      <MetaLine
                        parts={[
                          labels.source[lot.source],
                          lot.document?.number ??
                            lot.workOrder?.number ??
                            lot.reference,
                          lot.supplier?.name,
                          t("quality:lots.sampleOf", {
                            sample: lot.sampleSize,
                            lot: Number(lot.lotSize).toLocaleString(
                              i18n.language,
                            ),
                          }),
                          shortDate(lot.createdAt, i18n.language),
                        ]}
                      />
                    </>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {mayOpen && (
        <OpenLotDialog
          workspaceId={workspaceId}
          open={opening}
          onOpenChange={setOpening}
          onOpened={open}
        />
      )}
    </>
  );
}

type PlanFilter = "current" | "active" | "draft" | "archived";

function PlansList({ workspaceId, q, head }: ListProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useInspectionLabels();
  const { canUpdateInspectionPlans, isCheckingPermissions } =
    useWorkspacePermission();
  const [status, setStatus] = useState<PlanFilter>("current");
  const [usage, setUsage] = useState<PlanUsage | "all">("all");
  const [creating, setCreating] = useState(false);
  const query: PlanListQuery = {
    status,
    ...(usage !== "all" ? { usage } : {}),
    ...(q ? { q } : {}),
  };
  const plans = useInspectionPlans(workspaceId, query);
  const rows = plans.data?.plans ?? [];
  const filtered = Boolean(q || usage !== "all" || status !== "current");
  const mayEdit = !isCheckingPermissions && canUpdateInspectionPlans();
  const open = (planId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/quality/plans/$planId",
      params: { workspaceId, planId },
    });

  return (
    <>
      <ListToolbar>
        {head}
        <FilterSelect<PlanFilter>
          label={t("quality:plans.statusFilter")}
          value={status}
          onChange={setStatus}
          options={[
            { value: "current", label: t("quality:plans.filter.current") },
            { value: "active", label: labels.planStatus.active },
            { value: "draft", label: labels.planStatus.draft },
            { value: "archived", label: labels.planStatus.archived },
          ]}
        />
        <FilterSelect<PlanUsage | "all">
          label={t("quality:plans.usageFilter")}
          value={usage}
          onChange={setUsage}
          options={[
            { value: "all", label: t("quality:plans.filter.allUsages") },
            ...PLAN_USAGES.map((value) => ({
              value,
              label: labels.usage[value],
            })),
          ]}
        />
      </ListToolbar>
      {mayEdit && (
        <PageActions>
          <Button
            size="xs"
            className="gap-1"
            aria-label={t("quality:plans.new")}
            data-tip="page.primary"
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden className="size-3" />
            <TopBarLabel className="hidden sm:inline">
              {t("quality:plans.new")}
            </TopBarLabel>
          </Button>
        </PageActions>
      )}
      <div>
        {plans.isPending ? (
          <QualityRowsSkeleton />
        ) : plans.isError ? (
          plans.error instanceof HttpError && plans.error.status === 403 ? (
            <NoAccess />
          ) : (
            <QualityLoadError onRetry={() => void plans.refetch()} />
          )
        ) : rows.length === 0 ? (
          <QualityEmpty
            icon={<ListChecks aria-hidden />}
            title={
              filtered
                ? t("quality:plans.emptyFilteredTitle")
                : t("quality:plans.emptyTitle")
            }
            description={
              filtered
                ? t("quality:plans.emptyFilteredDescription")
                : t("quality:plans.emptyDescription")
            }
            action={
              !filtered && mayEdit ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("quality:plans.new")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul aria-label={t("quality:inspection.plans")}>
            {rows.map((plan) => (
              <li key={plan.id}>
                <ListRow
                  onClick={() => open(plan.id)}
                  number={plan.number}
                  muted={plan.status === "archived"}
                  title={plan.name}
                  meta={
                    <>
                      <Badge variant={planStatusVariant(plan.status)}>
                        {labels.planStatus[plan.status]}
                      </Badge>
                      <MetaLine
                        parts={[
                          t("quality:plans.revisionShort", {
                            revision: plan.revision,
                          }),
                          labels.usage[plan.usage],
                          plan.item
                            ? `${plan.item.number} · ${plan.item.name}`
                            : null,
                          plan.operation?.name,
                          plan.supplier?.name,
                          t("quality:plans.characteristicCount", {
                            count: plan.characteristicCount,
                          }),
                          shortDate(plan.updatedAt, i18n.language),
                        ]}
                      />
                    </>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {mayEdit && (
        <NewPlanDialog
          workspaceId={workspaceId}
          open={creating}
          onOpenChange={setCreating}
          onCreated={open}
        />
      )}
    </>
  );
}

function NoAccess() {
  const { t } = useTranslation();
  return (
    <QualityEmpty
      icon={<ListChecks aria-hidden />}
      title={t("quality:noAccess.title")}
      description={t("quality:noAccess.description")}
    />
  );
}
