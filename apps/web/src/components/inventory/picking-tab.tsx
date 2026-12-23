import { Link, useNavigate } from "@tanstack/react-router";
import { ClipboardCheck, Plus } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  errorText,
  HeaderAction,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { MemberPicker } from "@/components/people/person-picker";
import TaskPickerDialog, {
  type PickerGroup,
  type PickerTask,
} from "@/components/task/task-picker-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PickingListSummary } from "@/fetchers/inventory/picking";
import {
  useCreatePickingList,
  usePickingLists,
} from "@/hooks/queries/inventory/use-picking";
import useGlobalSearch from "@/hooks/queries/search/use-global-search";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { formatTaskKey } from "@/lib/task-key";
import { toast } from "@/lib/toast";
import { FormField, useFormSite } from "./document-fields";
import { SiteFilter } from "./list-parts";
import { BinPicker, SitePicker } from "./pickers";

// The picking board: lists still to pick and being picked side by side, or
// those finished lately. A list opens as its stock document, where lines
// are picked, marked short or not found, and the list is printed.

const OPEN_COLUMNS = ["to_pick", "picking"] as const;

export function PickingTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { canMoveStock } = useWorkspacePermission();
  const mayCreate = canMoveStock();
  const [creating, setCreating] = useState(false);
  const done = search.status === "done";
  const lists = usePickingLists(workspaceId, {
    state: done ? "done" : "open",
    ...(search.userId ? { assignee: search.userId } : {}),
    ...(search.siteId ? { siteId: search.siteId } : {}),
  });
  const rows = lists.data?.lists ?? [];
  const filtered = Boolean(search.userId || search.siteId);
  const columnLabels: Record<(typeof OPEN_COLUMNS)[number], string> = {
    to_pick: t("inventory:picking.columns.toPick"),
    picking: t("inventory:picking.columns.picking"),
  };

  return (
    <>
      <PageActions>
        {mayCreate && (
          <HeaderAction
            icon={Plus}
            label={t("inventory:picking.new")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar>
        <OptionSelect
          size="sm"
          label={t("inventory:picking.filterState")}
          value={done ? "done" : "open"}
          options={[
            { value: "open", label: t("inventory:picking.states.open") },
            { value: "done", label: t("inventory:picking.states.done") },
          ]}
          onChange={(next) =>
            onSearchChange({ status: next === "done" ? "done" : "" })
          }
        />
        <OptionSelect
          size="sm"
          label={t("inventory:picking.filterAssignee")}
          value={search.userId === "me" ? "me" : null}
          noneLabel={t("inventory:picking.everyone")}
          options={[{ value: "me", label: t("inventory:picking.mine") }]}
          onChange={(next) => onSearchChange({ userId: next ?? "" })}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
      </ListToolbar>
      <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-4">
        {lists.isPending ? (
          <RowsSkeleton rows={4} />
        ) : lists.isError ? (
          <LoadError onRetry={() => void lists.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<ClipboardCheck aria-hidden />}
            title={
              filtered
                ? t("inventory:picking.noMatchTitle")
                : done
                  ? t("inventory:picking.noneDoneTitle")
                  : t("inventory:picking.emptyTitle")
            }
            description={
              filtered
                ? t("inventory:picking.noMatchDescription")
                : t("inventory:picking.emptyDescription")
            }
            action={
              filtered ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onSearchChange({ userId: "", siteId: "" })}
                >
                  {t("inventory:stock.clearFilters")}
                </Button>
              ) : (
                mayCreate &&
                !done && (
                  <Button size="sm" onClick={() => setCreating(true)}>
                    <Plus aria-hidden />
                    {t("inventory:picking.new")}
                  </Button>
                )
              )
            }
          />
        ) : done ? (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((list) => (
              <PickingCard
                key={list.id}
                workspaceId={workspaceId}
                list={list}
              />
            ))}
          </ul>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {OPEN_COLUMNS.map((column) => {
              const inColumn = rows.filter((list) => list.state === column);
              return (
                <section
                  key={column}
                  aria-label={columnLabels[column]}
                  className="flex min-w-0 flex-col gap-2 rounded-lg bg-muted/40 p-2"
                >
                  <h2 className="flex items-center gap-2 px-1 font-medium text-sm">
                    {columnLabels[column]}
                    <Badge variant="secondary">{inColumn.length}</Badge>
                  </h2>
                  {inColumn.length === 0 ? (
                    <p className="px-1 py-3 text-muted-foreground text-sm">
                      {t("inventory:picking.columnEmpty")}
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {inColumn.map((list) => (
                        <PickingCard
                          key={list.id}
                          workspaceId={workspaceId}
                          list={list}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
        {lists.data?.more && (
          <p className="mt-3 text-muted-foreground text-xs">
            {t("inventory:picking.more")}
          </p>
        )}
      </div>
      <PickingListDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
      />
    </>
  );
}

export function PickingCard({
  workspaceId,
  list,
}: {
  workspaceId: string;
  list: PickingListSummary;
}) {
  const { t } = useTranslation();
  const handled = list.picked + list.short + list.noStock;
  const ready = list.state === "picking" && list.toPick === 0;
  return (
    <li>
      <Link
        to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
        params={{ workspaceId, documentId: list.id }}
        className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-card px-3 py-2.5 outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="font-medium text-sm tabular-nums">
            {list.number}
          </span>
          {list.state === "voided" && (
            <Badge variant="outline">{t("inventory:picking.voided")}</Badge>
          )}
          {ready && (
            <Badge variant="info">{t("inventory:picking.readyToFinish")}</Badge>
          )}
          <span className="ms-auto shrink-0 text-muted-foreground text-xs tabular-nums">
            {t("inventory:picking.progress", {
              done: handled,
              count: list.lines,
            })}
          </span>
        </span>
        {(list.workOrder || list.task) && (
          <span className="min-w-0 truncate text-sm">
            {list.workOrder?.number ?? list.task?.key}{" "}
            <span className="text-muted-foreground">{list.task?.title}</span>
          </span>
        )}
        <span
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          aria-hidden
        >
          <span
            className="block h-full rounded-full bg-primary"
            style={{
              width: `${list.lines ? Math.round((handled / list.lines) * 100) : 0}%`,
            }}
          />
        </span>
        <MetaLine
          parts={[
            list.site.name,
            list.assignee
              ? t("inventory:picking.pickedBy", { name: list.assignee.name })
              : t("inventory:picking.unassigned"),
            list.short > 0 &&
              t("inventory:picking.shortCount", { count: list.short }),
            list.noStock > 0 &&
              t("inventory:picking.noStockCount", { count: list.noStock }),
          ]}
        />
      </Link>
    </li>
  );
}

type SearchHit = {
  id: string;
  type: string;
  title: string;
  projectId?: string;
  projectName?: string;
  projectSlug?: string;
  taskNumber?: number;
  status?: string;
};

/** Finds a task (a work order's or any other) by key or title. */
function useTaskSearch(open: boolean, workspaceId: string) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(handle);
  }, [query]);
  const search = useGlobalSearch({
    q: open ? debounced : "",
    type: "tasks",
    workspaceId,
    limit: 20,
  });
  const groups = useMemo<PickerGroup[]>(() => {
    const hits = (search.data?.results ?? []) as SearchHit[];
    const items = hits
      .filter((hit) => hit.type === "task")
      .map((hit): PickerTask => {
        const key = formatTaskKey(hit.projectSlug ?? "", hit.taskNumber);
        return {
          id: hit.id,
          key,
          title: hit.title,
          projectId: hit.projectId ?? "",
          projectName: hit.projectName,
          label: `${key} ${hit.title}`,
          status: hit.status ?? "",
          hint: hit.projectName,
        };
      });
    return [{ value: "tasks", label: t("records:tasks.results"), items }];
  }, [search.data, t]);
  const searching = debounced !== query.trim() || search.isFetching;
  const status = !query.trim()
    ? t("records:tasks.typeToSearch")
    : search.isError && !searching
      ? t("records:tasks.searchError")
      : searching
        ? t("records:tasks.searching")
        : null;
  return { query, setQuery, groups, status };
}

/** A new picking list for a task: what it (or its work order) needs. */
export function PickingListDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const id = useId();
  const create = useCreatePickingList(workspaceId);
  const [task, setTask] = useState<PickerTask | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [chosenSite, setSiteId] = useState<string | null>(null);
  const { siteId } = useFormSite(workspaceId, chosenSite);
  const [binId, setBinId] = useState<string | null>(null);
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const finder = useTaskSearch(choosing, workspaceId);

  useEffect(() => {
    if (!open) {
      setTask(null);
      setSiteId(null);
      setBinId(null);
      setAssigneeId(null);
      setError(null);
    }
  }, [open]);

  const submit = () => {
    if (!task) {
      setError(t("inventory:picking.form.taskNeeded"));
      return;
    }
    setError(null);
    create.mutate(
      { taskId: task.id, toBinId: binId, assigneeId },
      {
        onSuccess: (made) => {
          toast.success(
            t("inventory:picking.form.created", { number: made.number }),
          );
          if (made.short.length > 0) {
            toast.warning(
              t("inventory:picking.form.short", {
                items: made.short.map((entry) => entry.item).join(", "),
              }),
            );
          }
          onOpenChange(false);
          void navigate({
            to: "/dashboard/workspace/$workspaceId/inventory/documents/$documentId",
            params: { workspaceId, documentId: made.documentId },
          });
        },
        onError: (caught) =>
          setError(errorText(caught, t("inventory:picking.form.failed"))),
      },
    );
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("inventory:picking.form.title")}</DialogTitle>
              <DialogDescription>
                {t("inventory:picking.form.description")}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              <FormField
                id={`${id}-task`}
                label={t("inventory:picking.form.task")}
              >
                <Button
                  id={`${id}-task`}
                  type="button"
                  variant="outline"
                  className="w-full justify-start truncate"
                  onClick={() => setChoosing(true)}
                >
                  {task ? task.label : t("inventory:picking.form.chooseTask")}
                </Button>
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id={`${id}-site`}
                  label={t("inventory:locations.form.site")}
                >
                  <SitePicker
                    id={`${id}-site`}
                    workspaceId={workspaceId}
                    value={siteId}
                    onChange={(next) => {
                      setSiteId(next);
                      setBinId(null);
                    }}
                  />
                </FormField>
                <FormField
                  id={`${id}-bin`}
                  label={t("inventory:picking.form.bringTo")}
                  hint={t("inventory:picking.form.bringToHint")}
                >
                  <BinPicker
                    id={`${id}-bin`}
                    workspaceId={workspaceId}
                    siteId={siteId}
                    value={binId}
                    onChange={(next) => setBinId(next)}
                  />
                </FormField>
              </div>
              <FormField
                id={`${id}-assignee`}
                label={t("inventory:picking.form.assignee")}
              >
                <MemberPicker
                  id={`${id}-assignee`}
                  workspaceId={workspaceId}
                  value={assigneeId}
                  onChange={setAssigneeId}
                />
              </FormField>
              {error && (
                <p role="alert" className="text-destructive-foreground text-sm">
                  {error}
                </p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button type="submit" loading={create.isPending}>
                {t("inventory:picking.form.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <TaskPickerDialog
        open={choosing}
        onOpenChange={setChoosing}
        query={finder.query}
        onQueryChange={finder.setQuery}
        placeholder={t("records:tasks.pickerPlaceholder")}
        groups={finder.groups}
        status={finder.status}
        onPick={(picked) => {
          setTask(picked);
          setChoosing(false);
        }}
      />
    </>
  );
}
