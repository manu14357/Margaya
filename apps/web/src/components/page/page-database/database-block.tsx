import {
  DATABASE_LIMITS,
  DATABASE_VIEW_TYPES,
  type DatabaseCellValue,
  type DatabaseData,
  type DatabaseRow,
  type DatabaseViewType,
  newDatabaseId,
  rowValue,
} from "@margaya/editor-schema";
import { useNavigate } from "@tanstack/react-router";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";
import {
  ChevronDown,
  Copy,
  Ellipsis,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import type { MentionMember } from "@/components/task/extensions/mention-list";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { useCreatePage } from "@/hooks/mutations/page/use-create-page";
import { useMentionMembers } from "@/hooks/use-mention-members";
import { cn } from "@/lib/cn";
import {
  addRow,
  addView,
  deleteView,
  duplicateView,
  KANBAN_GROUP_TYPES,
  renameDatabase,
  setRowPage,
  updateView,
} from "@/lib/page-database/ops";
import {
  groupRows,
  localDay,
  valueForGroupMove,
  viewRows,
} from "@/lib/page-database/query";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";
import { DatabaseCalendar } from "./database-calendar";
import {
  DatabaseContext,
  type DatabaseContextValue,
  useDatabase,
} from "./database-context";
import { DatabaseKanban } from "./database-kanban";
import { VIEW_ICONS, viewTypeLabel } from "./database-labels";
import { DatabaseRowDialog } from "./database-row-dialog";
import { rememberRowPage } from "./database-row-properties";
import { DatabaseTable } from "./database-table";
import { DatabaseToolbar } from "./database-toolbar";
import "./page-database.css";
import type { PageDatabaseOptions } from "./page-database-extension";
import {
  type DatabaseChange,
  useDatabaseStore,
  useEditorEditable,
} from "./use-database-store";
import { useRowPageTitles } from "./use-row-page-titles";
import { useRowRoom } from "./use-row-room";
import { useUndoableUpdate } from "./use-undoable-update";

function ViewTab({
  viewId,
  active,
  onSelect,
}: {
  viewId: string;
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const { data, update, editable } = useDatabase();
  const undoable = useUndoableUpdate();
  const view = data.views.find((v) => v.id === viewId);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  if (!view) return null;
  const Icon = VIEW_ICONS[view.type];
  const label = view.name || viewTypeLabel(t, view.type);

  if (renaming) {
    const save = () => {
      update((current) => updateView(current, view.id, { name: name.trim() }));
      setRenaming(false);
    };
    return (
      <input
        // biome-ignore lint/a11y/noAutofocus: opened to rename this view
        autoFocus
        className="margaya-db-input margaya-db-tab-input border"
        value={name}
        aria-label={t("pages:database.views.name")}
        onChange={(event) => setName(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") save();
          if (event.key === "Escape") setRenaming(false);
        }}
      />
    );
  }

  return (
    <div className={cn("margaya-db-tab", active && "is-active")}>
      <button
        type="button"
        role="tab"
        aria-selected={active}
        className="margaya-db-tab-button"
        onClick={onSelect}
        onDoubleClick={() => {
          if (!editable) return;
          setName(view.name);
          setRenaming(true);
        }}
      >
        <Icon className="size-3.5" aria-hidden />
        <span className="truncate">{label}</span>
      </button>
      {editable && active && (
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                className="margaya-db-icon-button"
                aria-label={t("pages:database.views.menu", { name: label })}
              />
            }
          >
            <ChevronDown className="size-3" aria-hidden />
          </MenuTrigger>
          <MenuPopup align="start" className="w-48">
            <MenuItem
              onClick={() => {
                setName(view.name);
                setRenaming(true);
              }}
            >
              <Pencil aria-hidden />
              {t("pages:database.views.rename")}
            </MenuItem>
            <MenuItem
              disabled={data.views.length >= DATABASE_LIMITS.views}
              onClick={() =>
                update((current) =>
                  duplicateView(
                    current,
                    view.id,
                    t("pages:database.views.copyName", { name: label }),
                  ),
                )
              }
            >
              <Copy aria-hidden />
              {t("pages:database.views.duplicate")}
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              variant="destructive"
              disabled={data.views.length <= 1}
              onClick={() =>
                undoable(
                  (current) => deleteView(current, view.id),
                  t("pages:database.views.deleted", { name: view.name }),
                )
              }
            >
              <Trash2 aria-hidden />
              {t("pages:database.views.delete")}
            </MenuItem>
          </MenuPopup>
        </Menu>
      )}
    </div>
  );
}

function DatabaseShell({
  context,
  children,
}: {
  context: DatabaseContextValue;
  children: ReactNode;
}) {
  return (
    <DatabaseContext.Provider value={context}>
      {children}
    </DatabaseContext.Provider>
  );
}

function DatabaseBody() {
  const { t } = useTranslation();
  const {
    data,
    update,
    editable,
    userId,
    titleEditRowId,
    editRowTitle,
    expandRow,
    deleteBlock,
  } = useDatabase();
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const view =
    data.views.find((v) => v.id === activeViewId) ?? data.views[0] ?? null;
  const rows = useMemo(
    () => (view ? viewRows(data, view, search) : []),
    [data, view, search],
  );
  const [title, setTitle] = useState<string | null>(null);

  // A new row this view doesn't show (a filter or search hides it) is
  // named in the row dialog instead.
  useEffect(() => {
    if (!titleEditRowId) return;
    if (rows.some((row) => row.id === titleEditRowId)) return;
    // Not stored yet (an editor without a live document updates later).
    if (!data.rows.some((row) => row.id === titleEditRowId)) return;
    editRowTitle(null);
    expandRow(titleEditRowId);
  }, [titleEditRowId, rows, data.rows, editRowTitle, expandRow]);

  const hasRowRoom = useRowRoom();

  if (!view) return null;

  const addViewOfType = (type: DatabaseViewType) => {
    const id = newDatabaseId();
    update((current) => addView(current, type, viewTypeLabel(t, type), id));
    setActiveViewId(id);
  };

  const addRowAtEnd = () => {
    if (!hasRowRoom()) return;
    const id = newDatabaseId();
    // A calendar row gets today, so it shows where its name is typed.
    const dateProperty =
      view.type === "calendar"
        ? data.properties.find(
            (p) => p.id === view.dateProperty && p.type === "date",
          )
        : undefined;
    // A card goes into the board's (or grouped table's) first group, not
    // "No value", which sits at the far end, often out of sight.
    const groupProperty =
      view.type !== "calendar"
        ? data.properties.find(
            (p) =>
              p.id === view.groupBy?.propertyId &&
              KANBAN_GROUP_TYPES.has(p.type),
          )
        : undefined;
    const firstGroup = groupProperty
      ? groupRows(data, view, rows)?.[0]
      : undefined;
    const cells: Record<string, DatabaseCellValue> = {};
    if (dateProperty) cells[dateProperty.id] = localDay(new Date());
    if (groupProperty && firstGroup) {
      cells[groupProperty.id] = valueForGroupMove(
        groupProperty,
        null,
        null,
        firstGroup,
      );
    }
    update((current) => addRow(current, { id, createdBy: userId, cells }));
    editRowTitle(id);
  };

  return (
    <>
      <div className="margaya-db-header">
        {editable ? (
          <input
            className="margaya-db-title is-editable"
            value={title ?? data.title}
            placeholder={t("pages:database.titlePlaceholder")}
            aria-label={t("pages:database.titleLabel")}
            title={t("pages:database.titleHint")}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => {
              if (title !== null && title !== data.title) {
                update((current) => renameDatabase(current, title.trim()));
              }
              setTitle(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") {
                setTitle(null);
                event.currentTarget.blur();
              }
            }}
          />
        ) : (
          data.title && <h3 className="margaya-db-title">{data.title}</h3>
        )}
        {editable && deleteBlock && (
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  className="margaya-db-icon-button margaya-db-block-menu"
                  aria-label={t("pages:database.block.menu")}
                  title={t("pages:database.block.menu")}
                />
              }
            >
              <Ellipsis className="size-4" aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end" className="w-48">
              <MenuItem variant="destructive" onClick={deleteBlock}>
                <Trash2 aria-hidden />
                {t("pages:database.block.delete")}
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
      </div>
      <div className="margaya-db-bar">
        <div
          role="tablist"
          aria-label={t("pages:database.views.label")}
          className="margaya-db-tabs"
        >
          {data.views.map((v) => (
            <ViewTab
              key={v.id}
              viewId={v.id}
              active={v.id === view.id}
              onSelect={() => setActiveViewId(v.id)}
            />
          ))}
          {editable && data.views.length < DATABASE_LIMITS.views && (
            <Menu>
              <MenuTrigger
                render={
                  <button
                    type="button"
                    className="margaya-db-icon-button"
                    aria-label={t("pages:database.views.add")}
                  />
                }
              >
                <Plus className="size-3.5" aria-hidden />
              </MenuTrigger>
              <MenuPopup align="start" className="w-44">
                {DATABASE_VIEW_TYPES.map((type) => {
                  const Icon = VIEW_ICONS[type];
                  return (
                    <MenuItem key={type} onClick={() => addViewOfType(type)}>
                      <Icon aria-hidden />
                      {viewTypeLabel(t, type)}
                    </MenuItem>
                  );
                })}
              </MenuPopup>
            </Menu>
          )}
        </div>
        <DatabaseToolbar
          view={view}
          search={search}
          onSearch={setSearch}
          onAddRow={addRowAtEnd}
        />
      </div>
      <div
        role="tabpanel"
        aria-label={view.name || viewTypeLabel(t, view.type)}
      >
        {view.type === "table" && <DatabaseTable view={view} rows={rows} />}
        {view.type === "kanban" && <DatabaseKanban view={view} rows={rows} />}
        {view.type === "calendar" && (
          <DatabaseCalendar view={view} rows={rows} />
        )}
      </div>
    </>
  );
}

// The row whose details dialog is open, kept outside the block: a newly
// created block's view is re-created when its data moves into the page's
// shared document (on the first interaction), which would drop React state
// and close the dialog the same click opened. Rows have unique ids, so the
// block that holds the row shows the dialog. Cleared when no block is mounted.
let openRowId: string | null = null;
const openRowListeners = new Set<() => void>();
let mountedShells = 0;

function setOpenRow(id: string | null) {
  if (openRowId === id) return;
  openRowId = id;
  for (const listener of openRowListeners) listener();
}

function subscribeOpenRow(listener: () => void) {
  openRowListeners.add(listener);
  return () => {
    openRowListeners.delete(listener);
  };
}

function useOpenRow(rows: readonly DatabaseRow[]) {
  const openRow = useSyncExternalStore(
    subscribeOpenRow,
    () => openRowId,
    () => null,
  );
  useEffect(() => {
    mountedShells += 1;
    return () => {
      mountedShells -= 1;
      // A remount mounts the new view before this runs out; leaving the
      // page doesn't, and then a later visit must not reopen the row.
      setTimeout(() => {
        if (mountedShells === 0) setOpenRow(null);
      }, 0);
    };
  }, []);
  const expanded =
    openRow && rows.some((row) => row.id === openRow) ? openRow : null;
  return { expanded, setExpanded: setOpenRow };
}

type ShellInput = {
  /** The block's id (its data's key in the page's Yjs document). */
  databaseId: string;
  data: DatabaseData;
  update: (change: DatabaseChange, origin?: string) => void;
  editable: boolean;
  options: PageDatabaseOptions;
  members: MentionMember[];
  /** Removes the block from the page; null when read-only. */
  deleteBlock: (() => void) | null;
};

function useShellContext({
  databaseId,
  data,
  update: write,
  editable,
  options,
  members,
  deleteBlock,
}: ShellInput): {
  context: DatabaseContextValue;
  expanded: string | null;
  setExpanded: (id: string | null) => void;
} {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { mutate: createPage } = useCreatePage();
  const { expanded, setExpanded } = useOpenRow(data.rows);
  const [titleEditRowId, setTitleEditRowId] = useState<string | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const opening = useRef(new Set<string>());
  // Edits from the views; a row's page is renamed with the row.
  const update = useRowPageTitles({
    data,
    update: write,
    editable,
    enabled: !options.publicView && Boolean(options.projectId),
    projectId: options.projectId,
  });

  const canOpenRowPage = useCallback(
    (row: DatabaseRow) =>
      !options.publicView &&
      Boolean(options.projectId) &&
      (Boolean(row.pageId) || (editable && Boolean(options.pageId))),
    [options.publicView, options.projectId, options.pageId, editable],
  );

  const goTo = useCallback(
    (pageId: string) =>
      navigate({
        to: "/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId",
        params: {
          workspaceId: options.workspaceId,
          projectId: options.projectId,
          pageId,
        },
      }),
    [navigate, options.workspaceId, options.projectId],
  );

  const openRowPage = useCallback(
    (row: DatabaseRow) => {
      const current = dataRef.current.rows.find((r) => r.id === row.id) ?? row;
      const remember = (pageId: string) => {
        if (options.pageId && databaseId) {
          rememberRowPage(pageId, {
            sourcePageId: options.pageId,
            databaseId,
            rowId: current.id,
          });
        }
      };
      if (current.pageId) {
        remember(current.pageId);
        void goTo(current.pageId);
        return;
      }
      if (!canOpenRowPage(current) || opening.current.has(current.id)) return;
      opening.current.add(current.id);
      const titleProperty = dataRef.current.properties[0];
      const title = titleProperty ? rowValue(current, titleProperty) : null;
      createPage(
        {
          projectId: options.projectId,
          parentId: options.pageId,
          ...(typeof title === "string" && title.trim()
            ? { title: title.trim().slice(0, 255) }
            : {}),
        },
        {
          onSuccess: (page) => {
            update((next) => setRowPage(next, current.id, page.id));
            remember(page.id);
            void goTo(page.id);
          },
          onError: (error) =>
            toast.error(
              pageErrorMessage(error) ?? t("pages:database.row.openFailed"),
            ),
          onSettled: () => opening.current.delete(current.id),
        },
      );
    },
    [
      canOpenRowPage,
      createPage,
      databaseId,
      goTo,
      options.pageId,
      options.projectId,
      t,
      update,
    ],
  );

  const names = useMemo(
    () => new Map(members.map((member) => [member.id, member.label])),
    [members],
  );
  const memberName = useCallback(
    (userId: string) => names.get(userId) || data.people[userId] || "",
    [names, data.people],
  );

  const context = useMemo<DatabaseContextValue>(
    () => ({
      data,
      update,
      editable,
      publicView: options.publicView,
      members,
      memberName,
      userId: options.userId,
      locale: i18n?.resolvedLanguage || i18n?.language || "en-US",
      openRowPage,
      canOpenRowPage,
      expandRow: setExpanded,
      titleEditRowId: editable ? titleEditRowId : null,
      editRowTitle: setTitleEditRowId,
      deleteBlock: editable ? deleteBlock : null,
    }),
    [
      data,
      update,
      editable,
      options.publicView,
      options.userId,
      members,
      memberName,
      i18n?.resolvedLanguage,
      i18n?.language,
      openRowPage,
      canOpenRowPage,
      titleEditRowId,
      setExpanded,
      deleteBlock,
    ],
  );
  return { context, expanded, setExpanded };
}

function Database(props: ShellInput) {
  const { context, expanded, setExpanded } = useShellContext(props);
  return (
    <DatabaseShell context={context}>
      <DatabaseBody />
      <DatabaseRowDialog rowId={expanded} onClose={() => setExpanded(null)} />
    </DatabaseShell>
  );
}

function MemberDatabase(props: Omit<ShellInput, "members">) {
  const members = useMentionMembers(props.options.workspaceId);
  return <Database {...props} members={members} />;
}

/** The node view of a database block. */
export default function DatabaseBlockView({
  editor,
  node,
  getPos,
  extension,
}: NodeViewProps) {
  const { t } = useTranslation();
  const options = extension.options as PageDatabaseOptions;
  const doc = options.getYDoc();
  const { data, update } = useDatabaseStore({ editor, node, getPos, doc });
  const editorEditable = useEditorEditable(editor);
  const editable = editorEditable && !options.publicView;

  // Like a page table's "Delete table": the block goes, and a toast offers
  // it back (Ctrl+Z works too). Its rows stay in the page's shared data
  // until the server tidies blocks deleted for good, so it comes back whole.
  const dataRef = useRef(data);
  dataRef.current = data;
  const deleteBlock = useCallback(() => {
    const pos = getPos();
    if (typeof pos !== "number") return;
    const current = editor.state.doc.nodeAt(pos);
    if (current?.type.name !== "pageDatabase") return;
    const restore = {
      type: "pageDatabase",
      attrs: { ...current.attrs, data: dataRef.current },
    };
    const deleted = editor
      .chain()
      .deleteRange({ from: pos, to: pos + current.nodeSize })
      // The text where the block was takes focus, so Ctrl+Z works next.
      .focus(pos, { scrollIntoView: false })
      .run();
    if (!deleted) return;
    toast.message(t("pages:database.block.deleted"), {
      action: {
        label: t("common:actions.undo"),
        onClick: () => {
          if (editor.isDestroyed || !editor.isEditable) return;
          const at = Math.min(pos, editor.state.doc.content.size);
          editor.chain().insertContentAt(at, restore).run();
        },
      },
    });
  }, [editor, getPos, t]);

  // The block's events never reach the editor's keymap, so Ctrl+Z / Ctrl+Y
  // on its buttons and grid step through the page's history here. Text
  // fields keep their own undo; dialogs and menus are portals elsewhere.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!editable || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const target = event.target as HTMLElement;
    if (!event.currentTarget.contains(target)) return;
    // (The page around the block is contenteditable too; only fields
    // inside the block count.)
    const field = target.closest(
      "input, textarea, select, [contenteditable='true']",
    );
    if (field && event.currentTarget.contains(field)) return;
    const key = event.key.toLowerCase();
    const redo = key === "y" || (key === "z" && event.shiftKey);
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    const block = event.currentTarget;
    if (redo) editor.commands.redo();
    else editor.commands.undo();
    // The step can remove the focused control (an added row or card), which
    // drops focus to the body where the next Ctrl+Z / Ctrl+Y goes nowhere.
    // Keep focus in the block.
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && block.contains(active)) return;
      if (block.isConnected) block.focus({ preventScroll: true });
    });
  };

  return (
    <NodeViewWrapper
      className="margaya-db"
      data-type="margaya-database"
      contentEditable={false}
      onKeyDown={onKeyDown}
      tabIndex={-1}
      aria-label={data.title || t("pages:database.ariaLabel")}
      role="region"
    >
      {options.publicView ? (
        <Database
          databaseId={String(node.attrs.id || "")}
          data={data}
          update={update}
          editable={false}
          options={options}
          members={[]}
          deleteBlock={null}
        />
      ) : (
        <MemberDatabase
          databaseId={String(node.attrs.id || "")}
          data={data}
          update={update}
          editable={editable}
          options={options}
          deleteBlock={editable ? deleteBlock : null}
        />
      )}
    </NodeViewWrapper>
  );
}
