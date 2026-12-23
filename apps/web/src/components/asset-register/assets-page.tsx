import { useNavigate } from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronRight,
  Download,
  Package,
  Plus,
  Printer,
  Search,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type {
  AssetKind,
  AssetListItem,
  AssetStatus,
} from "@/fetchers/asset-register/asset-register";
import { useExportAssets } from "@/hooks/mutations/asset-register/use-asset-mutations";
import { useAssets } from "@/hooks/queries/asset-register/use-assets";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import {
  buildAssetTree,
  flattenAssetTree,
  locationPaths,
} from "@/lib/asset-register/tree";
import { cn } from "@/lib/cn";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { toast } from "@/lib/toast";
import {
  AssetKindIcon,
  AssetStatusBadge,
  useAssetLabels,
} from "./asset-badges";
import { AssetFormDialog } from "./asset-form-dialog";
import { AssetImportDialog } from "./asset-import-dialog";
import { AssetLabelsDialog } from "./asset-labels-dialog";
import { AssetRegisterNote } from "./maintenance-note";

const ALL = "all";
const SEARCH_DEBOUNCE_MS = 250;
// The tree needs the whole register; the list asks the server to filter.
const TREE_LIMIT = 5000;

type View = "list" | "tree";

function RowsSkeleton() {
  return (
    <div className="divide-y divide-border/50">
      {Array.from({ length: 6 }, (_, index) => `asset-skeleton-${index}`).map(
        (key) => (
          <div key={key} className="flex h-12 items-center gap-3 px-4">
            <Skeleton className="size-4 rounded" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 flex-1" />
          </div>
        ),
      )}
    </div>
  );
}

/** "Assets and locations": the workspace's register, as a list or a tree. */
export default function AssetsPage({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useAssetLabels();
  const { canCreateAssets, canReadAssets, isCheckingPermissions } =
    useWorkspacePermission();
  const canCreate = !isCheckingPermissions && canCreateAssets();
  // A shared device reads the register: no exports or label printing.
  const onDevice = useSharedDeviceMode();

  const [view, setView] = useState<View>("list");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<AssetKind | typeof ALL>(ALL);
  const [status, setStatus] = useState<AssetStatus | typeof ALL>(ALL);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [printing, setPrinting] = useState(false);
  const exportAssets = useExportAssets();

  useEffect(() => {
    const timeout = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [search]);

  const query = useMemo(
    () =>
      view === "tree"
        ? { limit: TREE_LIMIT }
        : {
            ...(q ? { q } : {}),
            ...(kind !== ALL ? { kind } : {}),
            ...(status !== ALL ? { status } : {}),
          },
    [view, q, kind, status],
  );
  const assets = useAssets(workspaceId, query, canReadAssets());
  // Location names for the list's "Location" column.
  const everything = useAssets(workspaceId, { limit: TREE_LIMIT });
  const paths = useMemo(
    () => locationPaths(everything.data?.items ?? []),
    [everything.data],
  );
  const items = assets.data?.items ?? [];
  const treeRows = useMemo(
    () =>
      view === "tree" ? flattenAssetTree(buildAssetTree(items), collapsed) : [],
    [view, items, collapsed],
  );
  const chosen = (everything.data?.items ?? []).filter((item) =>
    selected.has(item.id),
  );

  const open = (item: AssetListItem) =>
    navigate({
      to: "/dashboard/workspace/$workspaceId/assets/$assetId",
      params: { workspaceId, assetId: item.id },
    });

  const toggle = (id: string, checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  const isFiltered =
    view === "list" && Boolean(q || kind !== ALL || status !== ALL);

  const row = (item: AssetListItem, depth = 0, hasChildren = false) => (
    <div
      key={item.id}
      className="flex min-h-12 items-center gap-2 border-border/50 border-b px-3 hover:bg-accent/40 sm:px-4"
    >
      <Checkbox
        checked={selected.has(item.id)}
        onCheckedChange={(checked) => toggle(item.id, checked === true)}
        aria-label={t("assets:list.select", { name: item.name })}
      />
      {view === "tree" && (
        <span
          className="flex shrink-0 items-center"
          style={{ paddingLeft: `${depth * 1.25}rem` }}
        >
          {hasChildren ? (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={
                collapsed.has(item.id)
                  ? t("assets:tree.expand", { name: item.name })
                  : t("assets:tree.collapse", { name: item.name })
              }
              aria-expanded={!collapsed.has(item.id)}
              onClick={() =>
                setCollapsed((current) => {
                  const next = new Set(current);
                  if (next.has(item.id)) next.delete(item.id);
                  else next.add(item.id);
                  return next;
                })
              }
            >
              {collapsed.has(item.id) ? <ChevronRight /> : <ChevronDown />}
            </Button>
          ) : (
            <span className="inline-block size-6" />
          )}
        </span>
      )}
      <button
        type="button"
        onClick={() => void open(item)}
        className="flex min-w-0 flex-1 flex-col gap-0.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:gap-3"
      >
        <span className="flex min-w-0 items-center gap-2">
          <AssetKindIcon kind={item.kind} />
          <span className="shrink-0 font-mono text-muted-foreground text-xs">
            {item.code}
          </span>
          <span className="min-w-0 truncate font-medium text-sm">
            {item.name}
          </span>
          <span className="sr-only">{labels.kind[item.kind]}</span>
        </span>
        {view === "list" && item.parentId && (
          <span className="min-w-0 truncate text-muted-foreground text-xs sm:ml-auto sm:max-w-[40%]">
            {paths.get(item.parentId) ?? ""}
          </span>
        )}
      </button>
      <div className="flex shrink-0 items-center gap-2">
        <AssetStatusBadge status={item.status} />
        {item.openTaskCount > 0 && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {t("assets:list.openTasks", { count: item.openTaskCount })}
          </span>
        )}
      </div>
    </div>
  );

  let content: React.ReactNode;
  if (assets.isPending) {
    content = <RowsSkeleton />;
  } else if (assets.isError) {
    content = (
      <div className="flex items-center gap-3 px-4 py-6 text-muted-foreground text-sm">
        <span>{t("assets:list.loadError")}</span>
        <Button variant="outline" size="xs" onClick={() => assets.refetch()}>
          {t("assets:list.retry")}
        </Button>
      </div>
    );
  } else if (items.length === 0 && isFiltered) {
    content = (
      <Empty className="py-16">
        <EmptyHeader>
          <EmptyTitle>{t("assets:list.noResults")}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setQ("");
              setKind(ALL);
              setStatus(ALL);
            }}
          >
            {t("assets:list.clearFilters")}
          </Button>
        </EmptyContent>
      </Empty>
    );
  } else if (items.length === 0) {
    content = (
      <Empty className="min-h-[50vh]">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Package />
          </EmptyMedia>
          <EmptyTitle>{t("assets:empty.title")}</EmptyTitle>
          <EmptyDescription>{t("assets:empty.description")}</EmptyDescription>
        </EmptyHeader>
        {canCreate && (
          <EmptyContent>
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus />
                {t("assets:actions.add")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setImporting(true)}
              >
                <Upload />
                {t("assets:actions.import")}
              </Button>
            </div>
          </EmptyContent>
        )}
      </Empty>
    );
  } else if (view === "tree") {
    content = (
      <div role="tree" aria-label={t("assets:tree.label")}>
        {treeRows.map((node) =>
          row(node.item, node.depth, node.children.length > 0),
        )}
      </div>
    );
  } else {
    content = (
      <div>
        {items.map((item) => row(item))}
        {assets.data?.truncated && (
          <p className="px-4 py-3 text-muted-foreground text-xs">
            {t("assets:list.truncated")}
          </p>
        )}
      </div>
    );
  }

  return (
    <>
      <PageTitle title={t("assets:title")} />
      <WorkspaceLayout
        title={t("assets:title")}
        headerActions={
          <>
            {selected.size > 0 && !onDevice && (
              <Button
                variant="outline"
                size="xs"
                className="gap-1"
                onClick={() => setPrinting(true)}
              >
                <Printer className="size-3" />
                <span className="max-sm:sr-only">
                  {t("assets:actions.printLabels", { count: selected.size })}
                </span>
              </Button>
            )}
            {onDevice ? null : (
              <Button
                variant="ghost"
                size="xs"
                className="gap-1"
                loading={exportAssets.isPending}
                onClick={() =>
                  exportAssets.mutate(workspaceId, {
                    onError: () => toast.error(t("assets:toast.exportError")),
                  })
                }
              >
                <Download className="size-3" />
                <span className="max-sm:sr-only">
                  {t("assets:actions.export")}
                </span>
              </Button>
            )}
            {canCreate && (
              <>
                <Button
                  variant="ghost"
                  size="xs"
                  className="gap-1"
                  onClick={() => setImporting(true)}
                >
                  <Upload className="size-3" />
                  <span className="max-sm:sr-only">
                    {t("assets:actions.import")}
                  </span>
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  className="gap-1"
                  data-tip="page.primary"
                  onClick={() => setCreating(true)}
                >
                  <Plus className="size-3" />
                  {t("assets:actions.add")}
                </Button>
              </>
            )}
          </>
        }
      >
        <div className="flex h-full min-h-0 flex-col">
          <div className="space-y-2 border-border/80 border-b bg-card px-3 py-2 sm:px-4">
            <AssetRegisterNote workspaceId={workspaceId} variant="list" />
            <div className="flex flex-wrap items-center gap-1.5">
              <ToggleGroup
                size="sm"
                variant="outline"
                value={[view]}
                onValueChange={(value) => {
                  const next = value[0];
                  if (next === "list" || next === "tree") setView(next);
                }}
                aria-label={t("assets:view.label")}
              >
                <ToggleGroupItem value="list">
                  {t("assets:view.list")}
                </ToggleGroupItem>
                <ToggleGroupItem value="tree">
                  {t("assets:view.tree")}
                </ToggleGroupItem>
              </ToggleGroup>
              {view === "list" && (
                <>
                  <div
                    className="relative w-full min-[480px]:w-56"
                    data-tip="page.search"
                  >
                    <Search className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 text-muted-foreground" />
                    <Input
                      type="search"
                      value={search}
                      maxLength={200}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder={t("assets:list.search")}
                      aria-label={t("assets:list.search")}
                      className="h-7.5 [&_[data-slot=input]]:h-7 [&_[data-slot=input]]:pl-8 [&_[data-slot=input]]:text-xs"
                    />
                  </div>
                  <Select
                    value={kind}
                    onValueChange={(value) =>
                      setKind(
                        value === "asset" || value === "location" ? value : ALL,
                      )
                    }
                  >
                    <SelectTrigger
                      size="sm"
                      className="h-7.5 w-32 text-xs"
                      aria-label={t("assets:filters.kind")}
                    >
                      <SelectValue>
                        {kind === ALL
                          ? t("assets:filters.allKinds")
                          : labels.kind[kind]}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>
                        {t("assets:filters.allKinds")}
                      </SelectItem>
                      <SelectItem value="asset">{labels.kind.asset}</SelectItem>
                      <SelectItem value="location">
                        {labels.kind.location}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={status}
                    onValueChange={(value) =>
                      setStatus(
                        value === "in_service" ||
                          value === "out_of_service" ||
                          value === "retired"
                          ? value
                          : ALL,
                      )
                    }
                  >
                    <SelectTrigger
                      size="sm"
                      className="h-7.5 w-36 text-xs"
                      aria-label={t("assets:filters.status")}
                    >
                      <SelectValue>
                        {status === ALL
                          ? t("assets:filters.allStatuses")
                          : labels.status[status]}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>
                        {t("assets:filters.allStatuses")}
                      </SelectItem>
                      <SelectItem value="in_service">
                        {labels.status.in_service}
                      </SelectItem>
                      <SelectItem value="out_of_service">
                        {labels.status.out_of_service}
                      </SelectItem>
                      <SelectItem value="retired">
                        {labels.status.retired}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </>
              )}
            </div>
          </div>
          <div className={cn("min-h-0 flex-1 overflow-auto")}>{content}</div>
        </div>
      </WorkspaceLayout>

      <AssetFormDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
      />
      <AssetImportDialog
        workspaceId={workspaceId}
        open={importing}
        onOpenChange={setImporting}
      />
      <AssetLabelsDialog
        workspaceId={workspaceId}
        assets={chosen}
        open={printing}
        onOpenChange={setPrinting}
      />
    </>
  );
}
