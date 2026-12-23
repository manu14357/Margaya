import { Link, useNavigate } from "@tanstack/react-router";
import {
  Folder,
  FolderOpen,
  Inbox,
  Link2,
  Plus,
  SearchX,
  ShoppingCart,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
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
import type {
  PurchaseRequest,
  PurchaseRequestList,
} from "@/fetchers/purchasing/requests";
import { useSetUpPurchaseRequests } from "@/hooks/mutations/purchasing/use-purchase-request-mutations";
import { usePurchaseRequests } from "@/hooks/queries/purchasing/use-purchase-requests";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { formatDateMedium } from "@/lib/format";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { RequestFormDialog } from "./request-form-dialog";
import { RequestOrderDialog } from "./request-order-dialog";
import { TEXT_LINK, usePurchasingError } from "./supplier-ui";

const FILTERS = ["open", "ordered", "closed", "all"] as const;
type Filter = (typeof FILTERS)[number];

/** Why no order can be made from a request now, in a few words. */
export function useRequestBlockLabel() {
  const { t } = useTranslation();
  return (block: PurchaseRequest["blockedBy"]): string | null => {
    switch (block) {
      case "approval_pending":
        return t("purchasing:requests.blocked.approvalPending");
      case "changes_requested":
        return t("purchasing:requests.blocked.changesRequested");
      case "rejected":
        return t("purchasing:requests.blocked.rejected");
      case "closed":
        return t("purchasing:requests.blocked.closed");
      default:
        return null;
    }
  };
}

/**
 * What people asked to buy. Each request is an ordinary task of one project,
 * so it is discussed, approved and planned like any other; this list adds
 * one thing, the purchase order made from it.
 */
export function RequestsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { canInProject } = useWorkspacePermission();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState(search.q ?? "");
  const status: Filter =
    FILTERS.find((value) => value === search.status) ?? "open";
  const query = { ...(search.q ? { q: search.q } : {}), status };
  const requests = usePurchaseRequests(workspaceId, query);
  const first = requests.data?.pages[0];
  const rows = requests.data?.pages.flatMap((page) => page.requests) ?? [];

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  if (requests.isPending) return <RowsSkeleton />;
  if (requests.isError || !first) {
    return <LoadError onRetry={() => void requests.refetch()} />;
  }
  if (first.projectHidden) {
    return (
      <EmptyState
        icon={<Inbox aria-hidden />}
        title={t("purchasing:requests.hiddenTitle")}
        description={t("purchasing:requests.hiddenDescription")}
      />
    );
  }
  if (!first.project) return <SetUpRequests workspaceId={workspaceId} />;

  const { project, formPath } = first;
  // A request is a task in the request project: a restricted project's role
  // caps task:create there.
  const canAsk = canInProject(project.id, "createTasks");
  const filterLabels: Record<Filter, string> = {
    open: t("purchasing:requests.filters.open"),
    ordered: t("purchasing:requests.filters.ordered"),
    closed: t("purchasing:requests.filters.closed"),
    all: t("purchasing:requests.filters.all"),
  };
  const copyForm = async (path: string) => {
    const copied = await copyToClipboard(
      new URL(path, window.location.origin).toString(),
    );
    if (copied) toast.success(t("purchasing:links.copied"));
    else toast.error(t("purchasing:links.copyFailed"));
  };

  return (
    <>
      <PageActions>
        {canAsk && (
          <HeaderAction
            icon={Plus}
            label={t("purchasing:requests.new")}
            onClick={() => setAdding(true)}
          />
        )}
        <MoreActions
          actions={[
            {
              id: "project",
              label: t("purchasing:requests.openProject"),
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
                    label: t("purchasing:requests.copyForm"),
                    icon: Link2,
                    onSelect: () => void copyForm(formPath),
                  },
                ]
              : []),
          ]}
        />
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("purchasing:requests.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("purchasing:requests.filters.label")}
          value={status}
          onChange={(value) =>
            onSearchChange({ status: !value || value === "open" ? "" : value })
          }
          options={FILTERS.map((value) => ({
            value,
            label: filterLabels[value],
          }))}
        />
      </ListToolbar>
      <ProjectLine workspaceId={workspaceId} list={first} />

      {rows.length === 0 ? (
        search.q || status !== "open" ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("purchasing:requests.noMatchTitle")}
            description={t("purchasing:requests.noMatchDescription")}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setText("");
                  onSearchChange({ q: "", status: "" });
                }}
              >
                {t("purchasing:suppliers.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Inbox aria-hidden />}
            title={t("purchasing:requests.emptyTitle")}
            description={t("purchasing:requests.emptyDescription")}
            action={
              canAsk ? (
                <Button size="sm" onClick={() => setAdding(true)}>
                  <Plus aria-hidden />
                  {t("purchasing:requests.new")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("purchasing:tabs.requests")}>
            {rows.map((request) => (
              <RequestRow
                key={request.taskId}
                workspaceId={workspaceId}
                request={request}
              />
            ))}
          </ListRows>
          {requests.hasNextPage && (
            <div className="px-3 py-3 sm:px-4">
              <Button
                variant="outline"
                size="sm"
                loading={requests.isFetchingNextPage}
                onClick={() => void requests.fetchNextPage()}
              >
                {t("purchasing:suppliers.list.more")}
              </Button>
            </div>
          )}
        </>
      )}
      {canAsk && (
        <RequestFormDialog
          workspaceId={workspaceId}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
    </>
  );
}

/** Where the requests live, and how many still wait to be let in. */
function ProjectLine({
  workspaceId,
  list,
}: {
  workspaceId: string;
  list: PurchaseRequestList;
}) {
  const { t } = useTranslation();
  if (!list.project) return null;
  const params = { workspaceId, projectId: list.project.id };
  return (
    <p className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-border/80 border-b px-3 py-2 text-muted-foreground text-xs sm:px-4">
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <Folder aria-hidden className="size-3.5 shrink-0" />
        {t("purchasing:requests.inProject")}{" "}
        <Link
          to="/dashboard/workspace/$workspaceId/project/$projectId"
          params={params}
          className={`min-w-0 break-words font-medium text-foreground ${TEXT_LINK}`}
        >
          {list.project.name}
        </Link>
      </span>
      {list.inIntake > 0 && (
        <Link
          to="/dashboard/workspace/$workspaceId/project/$projectId/intake"
          params={params}
          className={`font-medium text-foreground ${TEXT_LINK}`}
        >
          {t("purchasing:requests.inIntake", { count: list.inIntake })}
        </Link>
      )}
    </p>
  );
}

function RequestRow({
  workspaceId,
  request,
}: {
  workspaceId: string;
  request: PurchaseRequest;
}) {
  const { t } = useTranslation();
  const blockLabel = useRequestBlockLabel();
  const { canCreatePurchaseOrders } = useWorkspacePermission();
  const [ordering, setOrdering] = useState(false);
  const orderable = request.blockedBy === null && canCreatePurchaseOrders();
  const blocked = blockLabel(request.blockedBy);

  return (
    <li className="flex min-w-0 flex-col sm:flex-row sm:items-center sm:pe-3">
      <div className="min-w-0 flex-1">
        <ListRowLink
          link={
            <Link
              to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
              params={{
                workspaceId,
                projectId: request.projectId,
                taskId: request.taskId,
              }}
            />
          }
          number={request.key}
          title={request.title}
          muted={
            request.group === "cancelled" || request.blockedBy === "rejected"
          }
          meta={
            <MetaLine
              parts={[
                blocked ?? request.statusName,
                request.requester?.name,
                request.supplier?.name,
                request.itemCount > 0 &&
                  t("purchasing:suppliers.list.items", {
                    count: request.itemCount,
                  }),
                request.dueDate &&
                  t("purchasing:requests.neededBy", {
                    date: formatDateMedium(request.dueDate),
                  }),
              ]}
            />
          }
        />
      </div>
      {(request.order || orderable) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pb-2.5 sm:px-0 sm:pb-0">
          {request.order && (
            <Link
              to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
              params={{ workspaceId, orderId: request.order.id }}
              className={`inline-flex min-h-7 items-center gap-1.5 text-sm pointer-coarse:min-h-11 ${TEXT_LINK}`}
            >
              <ShoppingCart
                aria-hidden
                className="size-3.5 text-muted-foreground"
              />
              {request.order.status === "cancelled"
                ? t("purchasing:requests.orderCancelled", {
                    number: request.order.number,
                  })
                : t("purchasing:requests.orderIs", {
                    number: request.order.number,
                  })}
            </Link>
          )}
          {orderable && (
            <Button
              variant="outline"
              size="xs"
              onClick={() => setOrdering(true)}
            >
              <ShoppingCart aria-hidden />
              {t("purchasing:requests.createOrder")}
            </Button>
          )}
        </div>
      )}
      {orderable && (
        <RequestOrderDialog
          workspaceId={workspaceId}
          request={request}
          open={ordering}
          onOpenChange={setOrdering}
        />
      )}
    </li>
  );
}

/** No request project yet: make one from the template, or pick one. */
function SetUpRequests({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const explain = usePurchasingError();
  const { canManageWorkspace, canCreateProjects } = useWorkspacePermission();
  const setUp = useSetUpPurchaseRequests(workspaceId);
  const manages = canManageWorkspace();

  return (
    <EmptyState
      icon={<Inbox aria-hidden />}
      title={t("purchasing:requests.setup.title")}
      description={
        manages
          ? t("purchasing:requests.setup.description")
          : t("purchasing:requests.setup.askAdmin")
      }
      action={
        manages ? (
          <div className="flex flex-wrap justify-center gap-2">
            {canCreateProjects() && (
              <Button
                size="sm"
                loading={setUp.isPending}
                onClick={() =>
                  setUp.mutate(undefined, {
                    onSuccess: (project) =>
                      toast.success(
                        t("purchasing:requests.setup.done", {
                          project: project.name,
                        }),
                      ),
                    onError: (caught) => toast.error(explain(caught)),
                  })
                }
              >
                <Plus aria-hidden />
                {t("purchasing:requests.setup.create")}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void navigate({
                  to: "/dashboard/workspace/$workspaceId/purchasing",
                  params: { workspaceId },
                  search: { tab: "settings" },
                })
              }
            >
              <FolderOpen aria-hidden />
              {t("purchasing:requests.setup.choose")}
            </Button>
          </div>
        ) : undefined
      }
    />
  );
}
