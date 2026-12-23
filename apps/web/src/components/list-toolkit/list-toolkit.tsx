import {
  Bookmark,
  BookmarkPlus,
  Check,
  Columns3,
  Pencil,
  Save,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  errorText,
} from "@/components/maintenance/maintenance-common";
import { AuthContext } from "@/components/providers/auth-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type { ListKey, ListView } from "@/fetchers/list-view/list-view";
import { useListViewMutations } from "@/hooks/mutations/list-view/use-list-view-mutations";
import { useListViews } from "@/hooks/queries/list-view/use-list-views";
import {
  applyViewPatch,
  hiddenColumnsKey,
  isViewShown,
  type ListAddress,
  readHiddenColumns,
  toggleColumn,
  viewFiltersOf,
  writeHiddenColumns,
} from "@/lib/list-toolkit/state";
import { toast } from "@/lib/toast";

// The list toolkit: saved views and a column chooser for an app list, plus
// row selection for the bulk "change one field" (bulk-update-dialog.tsx).
// A list adopts it by naming its address keys and optional columns, and
// asking `visible(id)` before it draws a column. Filters stay in the
// address: applying a view writes them there, so links keep working.

export type ToolkitColumn = { id: string; label: string };

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function useListToolkit({
  workspaceId,
  list,
  columns,
  keys,
  address,
  onApply,
}: {
  workspaceId: string;
  list: ListKey;
  /** The columns a person may hide; number and title always show. */
  columns: readonly ToolkitColumn[];
  /** The list's address keys a view saves (filters, search, sort). */
  keys: readonly string[];
  address: ListAddress;
  /** Writes an address patch; "" clears a key. */
  onApply: (patch: Record<string, string>) => void;
}) {
  const { user } = useContext(AuthContext);
  const storageKey = hiddenColumnsKey(workspaceId, list, user?.id);
  const ids = useMemo(() => columns.map((column) => column.id), [columns]);
  const [stored, setStored] = useState<{ key: string; hidden: string[] }>(
    () => ({
      key: storageKey,
      hidden: readHiddenColumns(browserStorage(), storageKey, ids) ?? [],
    }),
  );
  // Another person or list in the same tab reads its own choice.
  const hidden =
    stored.key === storageKey
      ? stored.hidden
      : (readHiddenColumns(browserStorage(), storageKey, ids) ?? []);
  const setHidden = useCallback(
    (next: string[]) => {
      setStored({ key: storageKey, hidden: next });
      writeHiddenColumns(browserStorage(), storageKey, next);
    },
    [storageKey],
  );
  return {
    workspaceId,
    list,
    columns,
    keys,
    address,
    onApply,
    hidden,
    setHidden,
    visible: (id: string) => !hidden.includes(id),
  };
}

export type ListToolkit = ReturnType<typeof useListToolkit>;

const TOOL_BUTTON = "h-7.5 gap-1 px-2 text-xs sm:h-7.5 sm:text-xs";

/** The "Views" and "Columns" menus for a list's toolbar. */
export function ListToolkitMenus({ toolkit }: { toolkit: ListToolkit }) {
  return (
    <>
      <ViewsMenu toolkit={toolkit} />
      {toolkit.columns.length > 0 && <ColumnsMenu toolkit={toolkit} />}
    </>
  );
}

function ColumnsMenu({ toolkit }: { toolkit: ListToolkit }) {
  const { t } = useTranslation();
  const label = t("records:listTools.columns");
  const { columns, hidden, setHidden } = toolkit;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className={TOOL_BUTTON}
            title={label}
            aria-label={label}
            data-slot="list-columns"
          />
        }
      >
        <Columns3 aria-hidden />
        <span className="max-sm:sr-only">{label}</span>
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-48">
        <MenuGroup>
          <MenuGroupLabel>{t("records:listTools.columnsShown")}</MenuGroupLabel>
          {columns.map((column) => (
            <MenuCheckboxItem
              key={column.id}
              checked={!hidden.includes(column.id)}
              onCheckedChange={() => setHidden(toggleColumn(hidden, column.id))}
              closeOnClick={false}
            >
              {column.label}
            </MenuCheckboxItem>
          ))}
        </MenuGroup>
        {hidden.length > 0 && (
          <>
            <MenuSeparator />
            <MenuItem onClick={() => setHidden([])}>
              {t("records:listTools.showAllColumns")}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

function ViewsButton({ label, title }: { label: string; title?: string }) {
  return (
    <MenuTrigger
      render={
        <Button
          variant="outline"
          size="sm"
          className={TOOL_BUTTON}
          title={title ?? label}
          aria-label={title ? `${label}: ${title}` : label}
          data-slot="list-views"
        />
      }
    >
      <Bookmark aria-hidden />
      <span className="max-w-32 truncate max-sm:sr-only">{title ?? label}</span>
    </MenuTrigger>
  );
}

// Views load when the menu first opens: opening a list costs no request,
// and a list drawn without the query client (some tests) still works.
function ViewsMenu({ toolkit }: { toolkit: ListToolkit }) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  if (opened) return <LoadedViewsMenu toolkit={toolkit} />;
  return (
    <Menu onOpenChange={(open) => open && setOpened(true)}>
      <ViewsButton label={t("records:listTools.views")} />
    </Menu>
  );
}

function LoadedViewsMenu({ toolkit }: { toolkit: ListToolkit }) {
  const { t } = useTranslation();
  const { workspaceId, list, keys, address, onApply, hidden, setHidden } =
    toolkit;
  const views = useListViews(workspaceId, list);
  const mutations = useListViewMutations(workspaceId, list);
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState<ListView | null>(null);
  const [deleting, setDeleting] = useState<ListView | null>(null);
  const label = t("records:listTools.views");
  const all = views.data?.views ?? [];
  const canShare = views.data?.canShare ?? false;
  const shown = all.find((view) => isViewShown(view.filters, address, keys));
  const mine = all.filter((view) => view.mine && !view.shared);
  const shared = all.filter((view) => view.shared);

  const apply = (view: ListView) => {
    onApply(applyViewPatch(view.filters, keys));
    if (view.hiddenColumns) setHidden(view.hiddenColumns);
  };
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("records:listTools.saveFailed")));
  const overwrite = (view: ListView) =>
    mutations.update.mutate(
      {
        viewId: view.id,
        filters: viewFiltersOf(address, keys),
        hiddenColumns: hidden,
      },
      {
        onSuccess: () =>
          toast.success(t("records:listTools.updated", { name: view.name })),
        onError: failed,
      },
    );
  const share = (view: ListView, next: boolean) =>
    mutations.update.mutate(
      { viewId: view.id, shared: next },
      { onError: failed },
    );
  const item = (view: ListView) => (
    <MenuItem key={view.id} onClick={() => apply(view)}>
      {view === shown ? <Check aria-hidden /> : <Bookmark aria-hidden />}
      <span className="min-w-0 flex-1 truncate">{view.name}</span>
      {view.shared && !view.mine && view.ownerName && (
        <span className="ms-2 max-w-24 truncate text-muted-foreground text-xs">
          {view.ownerName}
        </span>
      )}
    </MenuItem>
  );

  return (
    <>
      <Menu defaultOpen>
        <ViewsButton label={label} title={shown?.name} />
        <MenuPopup align="end" className="w-64 max-w-[calc(100vw-1.5rem)]">
          {views.isPending ? (
            <div className="px-2 py-1.5 text-muted-foreground text-sm">
              {t("records:listTools.loading")}
            </div>
          ) : views.isError ? (
            <div className="px-2 py-1.5 text-muted-foreground text-sm">
              {t("records:listTools.loadFailed")}
            </div>
          ) : all.length === 0 ? (
            <div className="px-2 py-1.5 text-muted-foreground text-sm">
              {t("records:listTools.noViews")}
            </div>
          ) : (
            <>
              {mine.length > 0 && (
                <MenuGroup>
                  <MenuGroupLabel>
                    {t("records:listTools.myViews")}
                  </MenuGroupLabel>
                  {mine.map(item)}
                </MenuGroup>
              )}
              {shared.length > 0 && (
                <MenuGroup>
                  <MenuGroupLabel>
                    {t("records:listTools.sharedViews")}
                  </MenuGroupLabel>
                  {shared.map(item)}
                </MenuGroup>
              )}
            </>
          )}
          <MenuSeparator />
          <MenuItem onClick={() => setSaving(true)}>
            <BookmarkPlus aria-hidden />
            {t("records:listTools.saveView")}
          </MenuItem>
          {shown?.canEdit && (
            <>
              <MenuItem onClick={() => overwrite(shown)}>
                <Save aria-hidden />
                {t("records:listTools.updateView")}
              </MenuItem>
              <MenuItem onClick={() => setRenaming(shown)}>
                <Pencil aria-hidden />
                {t("records:listTools.renameView")}
              </MenuItem>
              {canShare && (
                <MenuItem onClick={() => share(shown, !shown.shared)}>
                  <Share2 aria-hidden />
                  {shown.shared
                    ? t("records:listTools.unshareView")
                    : t("records:listTools.shareView")}
                </MenuItem>
              )}
            </>
          )}
          {shown && (shown.canEdit || shown.mine) && (
            <MenuItem variant="destructive" onClick={() => setDeleting(shown)}>
              <Trash2 aria-hidden />
              {t("records:listTools.deleteView")}
            </MenuItem>
          )}
        </MenuPopup>
      </Menu>
      {saving && (
        <ViewNameDialog
          title={t("records:listTools.saveTitle")}
          description={t("records:listTools.saveDescription")}
          canShare={canShare}
          pending={mutations.create.isPending}
          onClose={() => setSaving(false)}
          onSubmit={({ name, shared: share }) =>
            mutations.create.mutate(
              {
                name,
                filters: viewFiltersOf(address, keys),
                hiddenColumns: hidden,
                shared: share,
              },
              {
                onSuccess: (view) => {
                  setSaving(false);
                  toast.success(
                    t("records:listTools.saved", { name: view.name }),
                  );
                },
                onError: failed,
              },
            )
          }
        />
      )}
      {renaming && (
        <ViewNameDialog
          title={t("records:listTools.renameTitle")}
          initialName={renaming.name}
          pending={mutations.update.isPending}
          onClose={() => setRenaming(null)}
          onSubmit={({ name }) =>
            mutations.update.mutate(
              { viewId: renaming.id, name },
              { onSuccess: () => setRenaming(null), onError: failed },
            )
          }
        />
      )}
      <ConfirmDelete
        name={deleting?.name ?? ""}
        description={
          deleting?.shared
            ? t("records:listTools.deleteSharedDescription")
            : t("records:listTools.deleteDescription")
        }
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        pending={mutations.remove.isPending}
        onConfirm={() =>
          deleting &&
          mutations.remove.mutate(deleting.id, {
            onSuccess: () => setDeleting(null),
            onError: failed,
          })
        }
      />
    </>
  );
}

function ViewNameDialog({
  title,
  description,
  initialName = "",
  canShare = false,
  pending,
  onClose,
  onSubmit,
}: {
  title: string;
  description?: string;
  initialName?: string;
  canShare?: boolean;
  pending: boolean;
  onClose: () => void;
  onSubmit: (input: { name: string; shared: boolean }) => void;
}) {
  const { t } = useTranslation();
  const nameId = useId();
  const shareId = useId();
  const [name, setName] = useState(initialName);
  const [shared, setShared] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) onSubmit({ name: name.trim(), shared });
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && (
              <DialogDescription>{description}</DialogDescription>
            )}
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={nameId}>{t("records:listTools.viewName")}</Label>
              <Input
                id={nameId}
                value={name}
                maxLength={80}
                autoFocus
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {canShare && (
              <div className="flex items-start gap-2">
                <Checkbox
                  id={shareId}
                  checked={shared}
                  onCheckedChange={(checked) => setShared(Boolean(checked))}
                />
                <Label htmlFor={shareId} className="font-normal leading-snug">
                  {t("records:listTools.shareWithWorkspace")}
                </Label>
              </div>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("records:listTools.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!name.trim()}>
              {t("records:listTools.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Row selection for the bulk change.

/** Chosen rows of the shown page; a new filter starts with none. */
export function useRowSelection(rowIds: readonly string[], resetKey: string) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [shownKey, setShownKey] = useState(resetKey);
  if (shownKey !== resetKey) {
    setShownKey(resetKey);
    setSelected(new Set());
  }
  const chosen = rowIds.filter((id) => selected.has(id));
  return {
    chosen,
    isChosen: (id: string) => selected.has(id),
    toggle: (id: string, on: boolean) =>
      setSelected((current) => {
        const next = new Set(current);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      }),
    setAll: (on: boolean) => setSelected(on ? new Set(rowIds) : new Set()),
    clear: () => setSelected(new Set()),
  };
}

export type RowSelection = ReturnType<typeof useRowSelection>;

/** Select all, the count, and the bulk change once rows are chosen. */
export function SelectionBar({
  selection,
  rowCount,
  onBulk,
  children,
}: {
  selection: RowSelection;
  rowCount: number;
  onBulk?: () => void;
  /** More actions for the chosen rows. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const count = selection.chosen.length;
  const all = rowCount > 0 && count === rowCount;
  return (
    <div
      className="flex min-h-10 flex-wrap items-center gap-2 border-border/50 border-b px-3 py-1.5 text-xs sm:px-4"
      data-slot="list-selection"
    >
      <Checkbox
        aria-label={t("records:listTools.selectAll")}
        checked={all}
        indeterminate={count > 0 && !all}
        onCheckedChange={(checked) => selection.setAll(Boolean(checked))}
      />
      <span className="text-muted-foreground" aria-live="polite">
        {count > 0
          ? t("records:listTools.selected", { count })
          : t("records:listTools.shown", { count: rowCount })}
      </span>
      {count > 0 && (
        <div className="ms-auto flex flex-wrap items-center gap-1">
          {onBulk && (
            <Button variant="outline" size="xs" onClick={onBulk}>
              <Pencil aria-hidden />
              {t("records:listTools.changeField")}
            </Button>
          )}
          {children}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("records:listTools.clearSelection")}
            title={t("records:listTools.clearSelection")}
            onClick={selection.clear}
          >
            <X aria-hidden />
          </Button>
        </div>
      )}
    </div>
  );
}

/** A list row with its checkbox in front. */
export function SelectableRow({
  checked,
  onChange,
  label,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** "Select PO-0042". */
  label: string;
  children: ReactNode;
}) {
  return (
    <li className="flex min-w-0 items-center">
      <span className="flex shrink-0 items-center ps-3 sm:ps-4">
        <Checkbox
          aria-label={label}
          checked={checked}
          onCheckedChange={(value) => onChange(Boolean(value))}
        />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

/** A list row: with its checkbox when rows can be chosen, else plain. */
export function ToolkitRow({
  selection,
  id,
  label,
  children,
}: {
  /** null: no bulk change on this list for the caller. */
  selection: RowSelection | null;
  id: string;
  /** "Select PO-0042". */
  label: string;
  children: ReactNode;
}) {
  if (!selection) return <li>{children}</li>;
  return (
    <SelectableRow
      checked={selection.isChosen(id)}
      onChange={(on) => selection.toggle(id, on)}
      label={label}
    >
      {children}
    </SelectableRow>
  );
}
