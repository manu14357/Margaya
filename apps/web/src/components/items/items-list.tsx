import { Link } from "@tanstack/react-router";
import { Package, PackageOpen, Pencil, Plus, Printer, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import {
  ListToolkitMenus,
  useListToolkit,
} from "@/components/list-toolkit/list-toolkit";
import {
  EmptyState,
  ListRowLink,
  ListToolbar,
  MetaLine,
  OptionSelect,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type {
  ItemKind,
  ItemListQuery,
  ItemRevisionStatus,
  ItemSummary,
  ItemSupply,
} from "@/fetchers/item/item";
import { useItemCategories, useItems } from "@/hooks/queries/item/use-items";
import { recordPictureUrl } from "@/lib/record-files/thumbnail";
import { BulkUpdateDialog } from "./bulk-update-dialog";
import {
  ITEM_KINDS,
  ITEM_SUPPLIES,
  REVISION_STATUSES,
  useItemLabels,
} from "./item-labels";
import { ItemLabelsDialog } from "./item-labels-dialog";
import {
  ItemFlag,
  ItemsLoadError,
  ItemsRowsSkeleton,
  RevisionStatusChip,
  useRevisionLabel,
} from "./item-ui";
import {
  hasItemListFilters,
  type ItemListFilters,
  readItemListFilters,
  rememberItemListFilters,
} from "./items-list-filters";

const SEARCH_DEBOUNCE_MS = 250;
// What a saved view keeps: the list's filters in the address.
const VIEW_KEYS = ["q", "kind", "category", "supply", "status", "active"];
type ActiveFilter = "active" | "inactive" | "all";

/** Changes when a filter does, to start the list again. */
const filtersKey = (filters: ItemListFilters) =>
  JSON.stringify([
    filters.q,
    filters.kind,
    filters.category,
    filters.supply,
    filters.status,
    filters.active,
  ]);

/**
 * The small picture of a row, or a blank one, so the names line up. It opens
 * the item like the rest of the row does, which is what keyboards and screen
 * readers use.
 */
function RowPicture({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: ItemSummary;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const picture = item.picture?.fileId === failed ? null : item.picture;
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/items/item/$itemId"
      params={{ workspaceId, itemId: item.id }}
      tabIndex={-1}
      aria-hidden
      data-slot="item-row-picture"
      className="ms-3 mt-2 flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted/40 sm:mt-0"
    >
      {picture ? (
        <img
          src={recordPictureUrl(workspaceId, picture)}
          alt=""
          loading="lazy"
          className="size-full object-contain"
          onError={() => setFailed(picture.fileId)}
        />
      ) : (
        <Package className="size-4 text-muted-foreground/60" />
      )}
    </Link>
  );
}

/** The item master: current revisions, with search, filters and paging. */
export function ItemsList({
  workspaceId,
  filters,
  onFiltersChange,
  onCreate,
  canBulkEdit,
}: {
  workspaceId: string;
  filters: ItemListFilters;
  onFiltersChange: (filters: ItemListFilters) => void;
  /** Opens "New item"; absent without the permission. */
  onCreate?: () => void;
  /** item:update: rows get a checkbox for "Change selected". */
  canBulkEdit: boolean;
}) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const revLabel = useRevisionLabel();
  const categories = useItemCategories(workspaceId);
  const { q, kind, supply, status, category, active } = filters;
  const [search, setSearch] = useState(q ?? "");
  const [cursor, setCursor] = useState<string | undefined>();
  const [pages, setPages] = useState<ItemSummary[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);

  const set = (patch: ItemListFilters) =>
    onFiltersChange({ ...filters, ...patch });
  const toolkit = useListToolkit({
    workspaceId,
    list: "items",
    keys: VIEW_KEYS,
    address: filters,
    // A view's values replace the filters; "" clears one.
    onApply: (patch) =>
      onFiltersChange(
        readItemListFilters({ ...filters, ...patch } as Record<
          string,
          unknown
        >),
      ),
    columns: [
      { id: "picture", label: t("records:listTools.col.picture") },
      { id: "status", label: t("records:listTools.col.status") },
      { id: "flags", label: t("records:listTools.col.flags") },
      { id: "details", label: t("records:listTools.col.details") },
      { id: "category", label: t("records:listTools.col.category") },
    ],
  });
  const show = toolkit.visible;
  // Typing goes to the address after a pause; an address that changed by
  // itself (Back, Clear filters) goes to the search box.
  const sentQ = useRef(q ?? "");
  const latest = useRef(set);
  latest.current = set;
  useEffect(() => {
    const typed = search.trim();
    if (typed === sentQ.current) return;
    const timeout = setTimeout(() => {
      sentQ.current = typed;
      latest.current({ q: typed || undefined });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [search]);
  useEffect(() => {
    if ((q ?? "") === sentQ.current) return;
    sentQ.current = q ?? "";
    setSearch(q ?? "");
  }, [q]);

  const base = useMemo<ItemListQuery>(
    () => ({
      ...(q ? { q } : {}),
      ...(kind ? { kind } : {}),
      ...(supply ? { supply } : {}),
      ...(status ? { status } : {}),
      ...(category ? { categoryId: category } : {}),
      ...(active ? { active } : {}),
    }),
    [q, kind, supply, status, category, active],
  );
  // A new filter starts again from the first page, with nothing selected.
  const key = filtersKey(filters);
  const [shownKey, setShownKey] = useState(key);
  if (key !== shownKey) {
    setShownKey(key);
    setCursor(undefined);
    setPages([]);
    setSelected(new Set());
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: key is the filters
  useEffect(() => {
    rememberItemListFilters(workspaceId, filters);
  }, [workspaceId, key]);
  const items = useItems(workspaceId, cursor ? { ...base, cursor } : base);
  // While the next page loads, the previous one is only a placeholder.
  const fresh = items.isPlaceholderData ? [] : (items.data?.items ?? []);
  const rows = cursor ? [...pages, ...fresh] : (items.data?.items ?? []);
  const filtered = hasItemListFilters(filters);
  const chosen = rows.filter((row) => selected.has(row.id));
  const allChosen = rows.length > 0 && chosen.length === rows.length;

  const clearFilters = () => {
    sentQ.current = "";
    setSearch("");
    onFiltersChange({});
  };
  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  // A list without any picture keeps its full width for the text.
  const pictured = show("picture") && rows.some((row) => row.picture);
  const activeLabel: Record<ActiveFilter, string> = {
    active: t("items:list.activeOnly"),
    inactive: t("items:list.inactiveOnly"),
    all: t("items:list.activeAll"),
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar
        trailing={
          <>
            <ListToolkitMenus toolkit={toolkit} />
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType="item"
              query={base as Record<string, string>}
            />
          </>
        }
      >
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("items:list.search")}
        />
        <OptionSelect
          size="sm"
          label={t("items:list.kindFilter")}
          value={kind ?? null}
          noneLabel={t("items:list.kindAll")}
          onChange={(value) =>
            set({ kind: (value ?? undefined) as ItemKind | undefined })
          }
          options={ITEM_KINDS.map((value) => ({
            value,
            label: labels.kind[value],
          }))}
        />
        <OptionSelect
          size="sm"
          label={t("items:list.categoryFilter")}
          value={category ?? null}
          noneLabel={t("items:list.categoryAll")}
          onChange={(value) => set({ category: value ?? undefined })}
          options={(categories.data?.categories ?? []).map((entry) => ({
            value: entry.id,
            label: entry.name,
          }))}
        />
        <OptionSelect
          size="sm"
          label={t("items:list.supplyFilter")}
          value={supply ?? null}
          noneLabel={t("items:list.supplyAll")}
          onChange={(value) =>
            set({ supply: (value ?? undefined) as ItemSupply | undefined })
          }
          options={ITEM_SUPPLIES.map((value) => ({
            value,
            label: labels.supply[value],
          }))}
        />
        <OptionSelect
          size="sm"
          label={t("items:list.statusFilter")}
          value={status ?? null}
          noneLabel={t("items:list.statusAll")}
          onChange={(value) =>
            set({
              status: (value ?? undefined) as ItemRevisionStatus | undefined,
            })
          }
          options={REVISION_STATUSES.map((value) => ({
            value,
            label: labels.status[value],
          }))}
        />
        <OptionSelect
          size="sm"
          label={t("items:list.activeFilter")}
          value={active ?? "active"}
          onChange={(value) =>
            set({
              active:
                value === "inactive" || value === "all" ? value : undefined,
            })
          }
          options={(["active", "inactive", "all"] as const).map((value) => ({
            value,
            label: activeLabel[value],
          }))}
        />
      </ListToolbar>

      {rows.length > 0 && (
        <div
          className="flex min-h-10 flex-wrap items-center gap-2 border-border/50 border-b px-3 py-1.5 text-xs sm:px-4"
          data-slot="items-selection"
        >
          <Checkbox
            aria-label={t("items:list.selectAll")}
            checked={allChosen}
            indeterminate={chosen.length > 0 && !allChosen}
            onCheckedChange={(checked) =>
              setSelected(
                checked ? new Set(rows.map((row) => row.id)) : new Set(),
              )
            }
          />
          <span className="text-muted-foreground" aria-live="polite">
            {chosen.length > 0
              ? t("items:list.selected", { count: chosen.length })
              : t("items:list.shown", { count: rows.length })}
          </span>
          {chosen.length > 0 && (
            <div className="ms-auto flex flex-wrap items-center gap-1">
              {canBulkEdit && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => setBulkOpen(true)}
                >
                  <Pencil aria-hidden />
                  {t("items:bulk.open")}
                </Button>
              )}
              <Button
                variant="outline"
                size="xs"
                onClick={() => setLabelsOpen(true)}
              >
                <Printer aria-hidden />
                {t("items:labels.open")}
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("items:list.clearSelection")}
                title={t("items:list.clearSelection")}
                onClick={() => setSelected(new Set())}
              >
                <X aria-hidden />
              </Button>
            </div>
          )}
        </div>
      )}

      {items.isPending && !cursor ? (
        <ItemsRowsSkeleton />
      ) : items.isError && rows.length === 0 ? (
        <ItemsLoadError onRetry={() => void items.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<PackageOpen aria-hidden />}
          title={
            filtered
              ? t("items:list.emptyFilteredTitle")
              : t("items:list.emptyTitle")
          }
          description={
            filtered
              ? t("items:list.emptyFilteredDescription")
              : t("items:list.emptyDescription")
          }
          action={
            filtered ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                {t("items:list.clearFilters")}
              </Button>
            ) : onCreate ? (
              <Button size="sm" onClick={onCreate}>
                <Plus aria-hidden />
                {t("items:list.new")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul
          aria-label={t("items:tabs.items")}
          className="divide-y divide-border/50 border-border/50 border-b"
        >
          {rows.map((item) => (
            <li
              key={item.id}
              className="flex min-w-0 items-start sm:items-center"
            >
              <span className="flex shrink-0 items-center ps-3 pt-3.5 sm:ps-4 sm:pt-0">
                <Checkbox
                  aria-label={t("items:list.selectItem", {
                    number: item.number,
                  })}
                  checked={selected.has(item.id)}
                  onCheckedChange={(checked) =>
                    toggle(item.id, Boolean(checked))
                  }
                />
              </span>
              {pictured && <RowPicture workspaceId={workspaceId} item={item} />}
              <span className="min-w-0 flex-1">
                <ListRowLink
                  link={
                    <Link
                      to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                      params={{ workspaceId, itemId: item.id }}
                    />
                  }
                  number={
                    item.revision
                      ? `${item.number} · ${revLabel(item.revision)}`
                      : item.number
                  }
                  title={item.name}
                  muted={!item.active}
                  meta={
                    <>
                      {show("status") && (
                        <RevisionStatusChip status={item.revisionStatus} />
                      )}
                      {show("flags") && !item.active && (
                        <ItemFlag>{t("items:flags.inactive")}</ItemFlag>
                      )}
                      {show("flags") && item.superseded && (
                        <ItemFlag>{t("items:flags.superseded")}</ItemFlag>
                      )}
                      {show("flags") && item.fromChange && (
                        <ItemFlag>{t("items:flags.fromChange")}</ItemFlag>
                      )}
                      <MetaLine
                        parts={[
                          ...(show("details")
                            ? [
                                labels.kind[item.kind],
                                labels.supply[item.supply],
                                item.unit.code,
                              ]
                            : []),
                          show("category")
                            ? (item.category?.name ?? null)
                            : null,
                        ]}
                      />
                    </>
                  }
                />
              </span>
            </li>
          ))}
        </ul>
      )}
      {items.data?.nextCursor && (
        <div className="flex justify-center p-3">
          <Button
            variant="outline"
            size="sm"
            loading={items.isFetching}
            onClick={() => {
              setPages(rows);
              setCursor(items.data?.nextCursor ?? undefined);
            }}
          >
            {t("items:list.loadMore")}
          </Button>
        </div>
      )}
      {canBulkEdit && (
        <BulkUpdateDialog
          workspaceId={workspaceId}
          items={chosen}
          open={bulkOpen}
          onOpenChange={setBulkOpen}
          onDone={() => setSelected(new Set())}
        />
      )}
      <ItemLabelsDialog
        workspaceId={workspaceId}
        items={chosen}
        open={labelsOpen}
        onOpenChange={setLabelsOpen}
      />
    </div>
  );
}
