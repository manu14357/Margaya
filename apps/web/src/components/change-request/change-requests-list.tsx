import { Link, useNavigate } from "@tanstack/react-router";
import { FileDiff, Plus, Tags } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  type MoreAction,
  MoreActions,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type {
  ChangeRequest,
  ChangeRequestListQuery,
  ChangeRequestSummary,
} from "@/fetchers/change-request/change-request";
import {
  useChangeRequestCategories,
  useChangeRequests,
} from "@/hooks/queries/change-request/use-change-requests";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import {
  ChangeRequestCategoriesDialog,
  CreateChangeRequestDialog,
} from "./change-request-dialogs";
import { STAGES, StageChip, useChangeRequestLabels } from "./change-request-ui";

const SEARCH_DEBOUNCE_MS = 250;
const PAGE = 50;

type StageFilter = NonNullable<ChangeRequestListQuery["stage"]>;

/** "P-0042 B → C", "P-0042 B (new version)", "+ Bracket" for one row. */
function itemSummary(
  item: ChangeRequestSummary["items"][number],
  labels: ReturnType<typeof useChangeRequestLabels>,
) {
  if (item.changeType === "new_part") {
    return `${labels.changeType.new_part}: ${item.number || item.name}`;
  }
  const from = `${item.number}${item.revision ? ` ${item.revision}` : ""}`;
  if (item.changeType === "revision" && item.newRevision) {
    return `${from} → ${item.newRevision}`;
  }
  return `${from} (${labels.changeType[item.changeType]})`;
}

export function useOpenChangeRequest(workspaceId: string) {
  const navigate = useNavigate();
  return (changeRequest: Pick<ChangeRequest, "projectId" | "taskId">) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId",
      params: {
        workspaceId,
        projectId: changeRequest.projectId,
        taskId: changeRequest.taskId,
      },
    });
}

/**
 * The engineering change list (the Changes tab of /items, and an item's
 * Changes tab when `itemId` is given). Open change requests first; each row
 * opens its task, where the change request is worked on.
 */
export function ChangeRequestsList({
  workspaceId,
  itemId,
  newFor,
}: {
  workspaceId: string;
  /** Only the change requests that touch this item. */
  itemId?: string;
  /** Raising from an item adds it at once. */
  newFor?: { id: string; label: string; supply?: string } | null;
}) {
  const { t } = useTranslation();
  const labels = useChangeRequestLabels();
  const openChangeRequest = useOpenChangeRequest(workspaceId);
  const {
    canCreateChangeRequests,
    canManageItemSettings,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const mayCreate = !isCheckingPermissions && canCreateChangeRequests();
  const mayManage = !isCheckingPermissions && canManageItemSettings();

  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [stage, setStage] = useState<StageFilter>(itemId ? "all" : "open");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [pages, setPages] = useState<ChangeRequestSummary[]>([]);
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);

  useEffect(() => {
    const timeout = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [search]);

  // The stage is always sent: the export's own default is every stage.
  const query = useMemo(
    () => ({
      stage,
      ...(q ? { q } : {}),
      ...(categoryId ? { categoryId } : {}),
      ...(itemId ? { itemId } : {}),
    }),
    [stage, q, categoryId, itemId],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new filter starts from the first page
  useEffect(() => {
    setOffset(0);
    setPages([]);
  }, [query]);

  const list = useChangeRequests(workspaceId, {
    ...query,
    limit: String(PAGE),
    ...(offset ? { offset: String(offset) } : {}),
  } as ChangeRequestListQuery);
  const categories = useChangeRequestCategories(workspaceId);
  // While the next page loads, the previous one is only a placeholder.
  const fresh = list.isPlaceholderData ? [] : (list.data?.changeRequests ?? []);
  const rows = offset
    ? [...pages, ...fresh]
    : (list.data?.changeRequests ?? []);
  const total = list.data?.total ?? 0;
  const defaultStage = itemId ? "all" : "open";
  const filtered = Boolean(q || categoryId || stage !== defaultStage);

  const clearFilters = () => {
    setSearch("");
    setQ("");
    setCategoryId(null);
    setStage(defaultStage);
  };

  const stageOptions: { value: StageFilter; label: string }[] = [
    { value: "open", label: t("changeRequests:list.stageOpen") },
    { value: "all", label: t("changeRequests:list.stageAll") },
    ...STAGES.map((value) => ({ value, label: labels.stage[value] })),
  ];

  const more: MoreAction[] = [];
  if (mayManage) {
    more.push({
      id: "categories",
      label: t("changeRequests:categories.open"),
      icon: Tags,
      onSelect: () => setManaging(true),
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!itemId && (
        <PageActions>
          {mayCreate && (
            <HeaderAction
              icon={Plus}
              label={t("changeRequests:list.new")}
              onClick={() => setCreating(true)}
            />
          )}
          <MoreActions actions={more} />
        </PageActions>
      )}
      <ListToolbar
        trailing={
          <>
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType="change_request"
              query={query}
            />
            {/* On an item's page the bar holds the item's own actions. */}
            {itemId && mayCreate && (
              <Button
                size="sm"
                className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
                onClick={() => setCreating(true)}
              >
                <Plus aria-hidden />
                {t("changeRequests:list.new")}
              </Button>
            )}
          </>
        }
      >
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("changeRequests:list.search")}
        />
        <OptionSelect
          size="sm"
          label={t("changeRequests:list.stageFilter")}
          value={stage}
          onChange={(value) => setStage((value as StageFilter) ?? defaultStage)}
          options={stageOptions}
        />
        <OptionSelect
          size="sm"
          label={t("changeRequests:list.categoryFilter")}
          value={categoryId}
          noneLabel={t("changeRequests:list.categoryAll")}
          onChange={setCategoryId}
          options={(categories.data?.categories ?? []).map((category) => ({
            value: category.id,
            label: category.name,
          }))}
        />
      </ListToolbar>

      {list.isPending && !offset ? (
        <RowsSkeleton />
      ) : list.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileDiff aria-hidden />}
          title={
            filtered
              ? t("changeRequests:list.emptyFilteredTitle")
              : itemId
                ? t("changeRequests:list.emptyItemTitle")
                : t("changeRequests:list.emptyTitle")
          }
          description={
            filtered
              ? t("changeRequests:list.emptyFilteredDescription")
              : itemId
                ? t("changeRequests:list.emptyItemDescription")
                : t("changeRequests:list.emptyDescription")
          }
          action={
            filtered ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                {t("changeRequests:list.clearFilters")}
              </Button>
            ) : mayCreate ? (
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus aria-hidden />
                {t("changeRequests:list.new")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ListRows label={t("changeRequests:list.label")}>
          {rows.map((row) => (
            <li key={row.id}>
              <ListRowLink
                link={
                  <Link
                    to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                    params={{
                      workspaceId,
                      projectId: row.projectId,
                      taskId: row.taskId,
                    }}
                  />
                }
                number={row.number}
                title={row.title}
                muted={row.stage === "cancelled"}
                meta={
                  <>
                    <StageChip stage={row.stage} />
                    <MetaLine
                      parts={[
                        row.category?.name ?? null,
                        ...row.items
                          .slice(0, 2)
                          .map((item) => itemSummary(item, labels)),
                        row.itemCount > 2
                          ? t("changeRequests:list.moreItems", {
                              count: row.itemCount - 2,
                            })
                          : null,
                        row.itemCount === 0
                          ? t("changeRequests:list.noItems")
                          : null,
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ListRows>
      )}
      {rows.length < total && (
        <div className="flex justify-center p-3">
          <Button
            variant="outline"
            size="sm"
            loading={list.isFetching}
            onClick={() => {
              setPages(rows);
              setOffset(rows.length);
            }}
          >
            {t("changeRequests:list.loadMore")}
          </Button>
        </div>
      )}

      <CreateChangeRequestDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        item={newFor}
        onCreated={openChangeRequest}
      />
      {mayManage && (
        <ChangeRequestCategoriesDialog
          workspaceId={workspaceId}
          open={managing}
          onOpenChange={setManaging}
        />
      )}
    </div>
  );
}
