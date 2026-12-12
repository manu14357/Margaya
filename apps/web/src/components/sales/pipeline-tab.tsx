import { Link } from "@tanstack/react-router";
import { FolderOpen, Link2, Plus, SearchX, Target } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useCustomerError } from "@/components/customers/customer-ui";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  MoreActions,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type {
  Opportunity,
  Pipeline,
  PipelineQuery,
} from "@/fetchers/sales/pipeline";
import { useSetUpPipeline } from "@/hooks/mutations/sales/use-pipeline-mutations";
import {
  usePipeline,
  usePipelineRequests,
} from "@/hooks/queries/sales/use-pipeline";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { SalesMoney } from "./money";
import { OpportunityDialog } from "./opportunity-dialogs";
import { PipelineBoard } from "./pipeline-board";
import { PipelineRequests } from "./pipeline-requests";
import {
  CloseDay,
  OpportunityMenu,
  OpportunityOutcomeBadge,
  useOutcomeLabels,
} from "./pipeline-ui";

const OUTCOMES = ["open", "won", "lost", "all"] as const;
type OutcomeFilter = (typeof OUTCOMES)[number];

/** The address as the API's filters; open deals unless it says otherwise. */
export function pipelineQuery(search: {
  q?: string;
  status?: string;
  customerId?: string;
}): PipelineQuery & { outcome: OutcomeFilter } {
  return {
    outcome: OUTCOMES.find((value) => value === search.status) ?? "open",
    ...(search.q ? { q: search.q } : {}),
    ...(search.customerId ? { customerId: search.customerId } : {}),
  };
}

/** The columns a filter can fill, so an empty one means something. */
export const shownStages = (
  stages: Pipeline["stages"],
  outcome: OutcomeFilter,
) => stages.filter((stage) => outcome === "all" || stage.outcome === outcome);

/**
 * Deals that may become orders. Each is an ordinary task of one project, so
 * it is planned, discussed and automated like any other; its column is the
 * stage.
 */
export function PipelineTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const outcomeLabels = useOutcomeLabels();
  const {
    canCreateSalesQuotes,
    canCreateTasks,
    canReadCustomers,
    canTriageIntake,
  } = useWorkspacePermission();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState(search.q ?? "");
  const query = pipelineQuery(search);
  const pipeline = usePipeline(workspaceId, query);
  const asList = search.view === "list";
  const project = pipeline.data?.project;
  const canTake = canTriageIntake() && canCreateSalesQuotes();
  const requests = usePipelineRequests(
    workspaceId,
    Boolean(project) && canTake,
  );

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  if (pipeline.isPending) return <RowsSkeleton />;
  if (pipeline.isError) {
    return <LoadError onRetry={() => void pipeline.refetch()} />;
  }
  if (pipeline.data.projectHidden) {
    return (
      <EmptyState
        icon={<Target aria-hidden />}
        title={t("sales:pipeline.hiddenTitle")}
        description={t("sales:pipeline.hiddenDescription")}
      />
    );
  }
  if (!project) return <SetUpPipeline workspaceId={workspaceId} />;

  const { opportunities, total } = pipeline.data;
  const canAdd = canCreateSalesQuotes() && canCreateTasks();
  const filtered = Boolean(search.q || search.customerId);
  const clear = () => {
    setText("");
    onSearchChange({ q: "", status: "", customerId: "" });
  };
  const formPath = requests.data?.formPath;
  const copyForm = async (path: string) => {
    const copied = await copyToClipboard(
      new URL(path, window.location.origin).toString(),
    );
    if (copied) toast.success(t("sales:pipeline.requests.formCopied"));
    else toast.error(t("sales:pipeline.requests.formNotCopied"));
  };

  return (
    <>
      <PageActions>
        {canAdd && (
          <HeaderAction
            icon={Plus}
            label={t("sales:pipeline.new")}
            onClick={() => setAdding(true)}
          />
        )}
        <MoreActions
          actions={[
            {
              id: "project",
              label: t("sales:pipeline.openProject"),
              icon: FolderOpen,
              render: (
                <Link
                  to="/dashboard/workspace/$workspaceId/project/$projectId"
                  params={{ workspaceId, projectId: project.id }}
                />
              ),
            },
            ...(formPath
              ? [
                  {
                    id: "form",
                    label: t("sales:pipeline.requests.copyForm"),
                    icon: Link2,
                    onSelect: () => void copyForm(formPath),
                  },
                ]
              : []),
          ]}
        />
      </PageActions>
      <ListToolbar
        trailing={
          <ToggleGroup
            size="sm"
            variant="outline"
            aria-label={t("sales:pipeline.view")}
            value={[asList ? "list" : "board"]}
            onValueChange={([next]) => {
              if (next) onSearchChange({ view: next === "list" ? "list" : "" });
            }}
          >
            <Toggle value="board" className="px-2 text-xs">
              {t("sales:pipeline.board")}
            </Toggle>
            <Toggle value="list" className="px-2 text-xs">
              {t("sales:pipeline.list")}
            </Toggle>
          </ToggleGroup>
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("sales:pipeline.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("sales:pipeline.outcome.label")}
          value={query.outcome}
          onChange={(value) =>
            onSearchChange({ status: !value || value === "open" ? "" : value })
          }
          options={OUTCOMES.map((value) => ({
            value,
            label:
              value === "all"
                ? t("sales:pipeline.outcome.all")
                : outcomeLabels[value],
          }))}
        />
        {canReadCustomers() && (
          <CustomerPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("sales:pipeline.customer")}
            noneLabel={t("sales:pipeline.anyCustomer")}
            value={search.customerId ?? null}
            onChange={(customerId) =>
              onSearchChange({ customerId: customerId ?? "" })
            }
          />
        )}
      </ListToolbar>
      <PipelineRequests
        workspaceId={workspaceId}
        requests={requests.data?.requests ?? []}
      />
      {total > opportunities.length && (
        <p
          role="status"
          className="border-border/80 border-b px-3 py-2 text-muted-foreground text-sm sm:px-4"
        >
          {t("sales:pipeline.cut", { shown: opportunities.length, total })}
        </p>
      )}
      {opportunities.length === 0 ? (
        filtered || query.outcome !== "open" ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("sales:pipeline.noMatchTitle")}
            description={t("sales:pipeline.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("customers:list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Target aria-hidden />}
            title={t("sales:pipeline.emptyTitle")}
            description={t("sales:pipeline.emptyDescription")}
            action={
              canAdd ? (
                <Button size="sm" onClick={() => setAdding(true)}>
                  <Plus aria-hidden />
                  {t("sales:pipeline.new")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : asList ? (
        <ListRows label={t("sales:tabs.pipeline")}>
          {opportunities.map((deal) => (
            <DealRow
              key={deal.taskId}
              workspaceId={workspaceId}
              deal={deal}
              stages={pipeline.data.stages}
            />
          ))}
        </ListRows>
      ) : (
        <PipelineBoard
          workspaceId={workspaceId}
          pipeline={pipeline.data}
          stages={shownStages(pipeline.data.stages, query.outcome)}
        />
      )}
      {canAdd && (
        <OpportunityDialog
          workspaceId={workspaceId}
          stages={pipeline.data.stages}
          customerId={search.customerId}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
    </>
  );
}

function DealRow({
  workspaceId,
  deal,
  stages,
}: {
  workspaceId: string;
  deal: Opportunity;
  stages: Pipeline["stages"];
}) {
  return (
    <li className="flex min-w-0 items-center pe-2 sm:pe-3">
      <div className="min-w-0 flex-1">
        <ListRowLink
          link={
            <Link
              to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
              params={{
                workspaceId,
                projectId: deal.projectId,
                taskId: deal.taskId,
              }}
            />
          }
          number={deal.key}
          title={deal.title}
          muted={deal.outcome === "lost"}
          meta={
            <>
              <MetaLine
                className="max-sm:order-1"
                parts={[
                  deal.customer?.name,
                  deal.expectedCloseOn && deal.outcome === "open" ? (
                    <CloseDay key="close" deal={deal} />
                  ) : null,
                  deal.lostReason?.name,
                  deal.owner?.name,
                  deal.quotes[0]?.number,
                  deal.valueHidden || deal.value !== null ? (
                    <SalesMoney
                      key="value"
                      value={deal.value}
                      currency={deal.currency ?? ""}
                      className="text-foreground"
                    />
                  ) : null,
                ]}
              />
              {deal.outcome === "open" ? (
                <span className="text-muted-foreground text-xs">
                  {deal.stageName ?? deal.stage}
                </span>
              ) : (
                <OpportunityOutcomeBadge outcome={deal.outcome} />
              )}
            </>
          }
        />
      </div>
      <OpportunityMenu workspaceId={workspaceId} deal={deal} stages={stages} />
    </li>
  );
}

/** Nothing is chosen yet: make a project for the deals, or pick one. */
function SetUpPipeline({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const explain = useCustomerError();
  const { canManageWorkspace, canCreateProjects } = useWorkspacePermission();
  const setUp = useSetUpPipeline(workspaceId);
  const may = canManageWorkspace();
  return (
    <EmptyState
      icon={<Target aria-hidden />}
      title={t("sales:pipeline.setUp.title")}
      description={
        may
          ? t("sales:pipeline.setUp.description")
          : t("sales:pipeline.setUp.ask")
      }
      action={
        may ? (
          <div className="flex flex-wrap justify-center gap-2">
            {canCreateProjects() && (
              <Button
                size="sm"
                loading={setUp.isPending}
                onClick={() =>
                  setUp.mutate(undefined, {
                    onSuccess: (project) =>
                      toast.success(
                        t("sales:pipeline.setUp.done", { name: project.name }),
                      ),
                    onError: (caught) => toast.error(explain(caught)),
                  })
                }
              >
                {t("sales:pipeline.setUp.create")}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              render={
                <Link
                  to="/dashboard/workspace/$workspaceId/sales"
                  params={{ workspaceId }}
                  search={{ tab: "settings" }}
                />
              }
            >
              {t("sales:pipeline.setUp.choose")}
            </Button>
          </div>
        ) : undefined
      }
    />
  );
}
