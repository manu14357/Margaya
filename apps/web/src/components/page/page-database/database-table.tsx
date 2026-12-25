import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import {
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  DATABASE_LIMITS,
  type DatabaseProperty,
  type DatabaseRow,
  type DatabaseStat,
  type DatabaseView,
  formatDatabaseNumber,
  newDatabaseId,
  rowValue,
} from "@margaya/editor-schema";
import {
  ArrowDown,
  ArrowUp,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  GripVertical,
  Maximize2,
  Plus,
  Rows3,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "@/components/ui/menu";
import { cn } from "@/lib/cn";
import {
  addRow,
  deleteRows,
  duplicateRow,
  moveColumn,
  moveColumnBy,
  moveRowBy,
  orderedColumns,
  setCell,
  setColumn,
} from "@/lib/page-database/ops";
import {
  groupRows,
  type RowGroup,
  valueForGroupMove,
} from "@/lib/page-database/query";
import { computeStat, statKind, statsFor } from "@/lib/page-database/stats";
import {
  CellDisplay,
  CellEditor,
  type EditorExit,
  editsInline,
} from "./database-cells";
import { DND_ACCESSIBILITY, useDatabase } from "./database-context";
import { GroupLabel } from "./database-group-label";
import {
  PROPERTY_ICONS,
  propertyTypeLabel,
  statLabel,
} from "./database-labels";
import { PropertyMenu } from "./database-property-menu";
import { useRowRoom } from "./use-row-room";
import { useUndoableUpdate } from "./use-undoable-update";

const TITLE_WIDTH = 260;
const COLUMN_WIDTH = 180;
const GUTTER_WIDTH = 28;

type ActiveCell = { rowId: string; propertyId: string };
type Editing = ActiveCell & { initialText?: string };

function columnWidth(view: DatabaseView, property: DatabaseProperty) {
  return (
    view.columns[property.id]?.width ??
    (property.type === "title" ? TITLE_WIDTH : COLUMN_WIDTH)
  );
}

// ---------------------------------------------------------------------------
// Header

function HeaderCell({
  property,
  view,
  width,
  onResize,
  onResizeEnd,
}: {
  property: DatabaseProperty;
  view: DatabaseView;
  width: number;
  onResize: (width: number) => void;
  onResizeEnd: (width: number) => void;
}) {
  const { t } = useTranslation();
  const { editable } = useDatabase();
  const [menuOpen, setMenuOpen] = useState(false);
  const ref = useRef<HTMLTableCellElement | null>(null);
  const isTitle = property.type === "title";
  const sortable = useSortable({
    id: property.id,
    disabled: !editable || isTitle,
  });
  const Icon = PROPERTY_ICONS[property.type];
  const name = property.name || propertyTypeLabel(t, property.type);

  const startResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const start = width;
    const clamp = (value: number) =>
      Math.round(
        Math.min(
          DATABASE_LIMITS.columnWidth.max,
          Math.max(DATABASE_LIMITS.columnWidth.min, value),
        ),
      );
    let latest = start;
    const move = (moveEvent: PointerEvent) => {
      latest = clamp(start + moveEvent.clientX - startX);
      onResize(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      onResizeEnd(latest);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const nudge = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 64 : 16;
    const delta =
      event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    if (!delta) return;
    event.preventDefault();
    const next = Math.min(
      DATABASE_LIMITS.columnWidth.max,
      Math.max(DATABASE_LIMITS.columnWidth.min, width + delta),
    );
    onResizeEnd(next);
  };

  return (
    <th
      ref={(element) => {
        ref.current = element;
        sortable.setNodeRef(element);
      }}
      scope="col"
      className={cn("margaya-db-th", sortable.isDragging && "is-dragging")}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
    >
      {editable ? (
        <button
          type="button"
          className="margaya-db-th-button"
          aria-label={t("pages:database.property.menu", { name })}
          onClick={() => setMenuOpen(true)}
          {...(isTitle ? {} : sortable.attributes)}
          {...(isTitle ? {} : sortable.listeners)}
          aria-roledescription={undefined}
        >
          <Icon className="size-3.5 shrink-0 opacity-70" aria-hidden />
          <span className="truncate">{name}</span>
        </button>
      ) : (
        <span className="margaya-db-th-button">
          <Icon className="size-3.5 shrink-0 opacity-70" aria-hidden />
          <span className="truncate">{name}</span>
        </span>
      )}
      {editable && (
        // Drag with the pointer; from the keyboard, the arrow keys resize.
        <button
          type="button"
          className="margaya-db-resize"
          aria-label={t("pages:database.property.resize", { name })}
          onPointerDown={startResize}
          onKeyDown={nudge}
        />
      )}
      {menuOpen && (
        <PropertyMenu
          property={property}
          view={view}
          anchor={ref}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </th>
  );
}

// ---------------------------------------------------------------------------
// Rows

function RowMenu({
  row,
  onInsert,
  onMove,
  canMoveUp,
  canMoveDown,
  sorted,
}: {
  row: DatabaseRow;
  onInsert: (placement: "above" | "below") => void;
  onMove: (offset: -1 | 1) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** The view sorts its rows, so they can't be moved by hand. */
  sorted: boolean;
}) {
  const { t } = useTranslation();
  const { update, openRowPage, canOpenRowPage, expandRow, userId } =
    useDatabase();
  const undoable = useUndoableUpdate();
  const hasRowRoom = useRowRoom();
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            className="margaya-db-row-handle"
            aria-label={t("pages:database.row.menu")}
          />
        }
      >
        <GripVertical className="size-3.5" aria-hidden />
      </MenuTrigger>
      <MenuPopup align="start" className="w-64 max-w-[calc(100vw-2rem)]">
        <MenuItem onClick={() => expandRow(row.id)}>
          <Maximize2 aria-hidden />
          {t("pages:database.row.expand")}
        </MenuItem>
        {canOpenRowPage(row) && (
          <MenuItem onClick={() => openRowPage(row)}>
            <FileText aria-hidden />
            {t("pages:database.row.openPage")}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem onClick={() => onInsert("above")}>
          <BetweenHorizontalStart aria-hidden />
          {t("pages:database.row.insertAbove")}
        </MenuItem>
        <MenuItem onClick={() => onInsert("below")}>
          <BetweenHorizontalEnd aria-hidden />
          {t("pages:database.row.insertBelow")}
        </MenuItem>
        <MenuItem disabled={!canMoveUp} onClick={() => onMove(-1)}>
          <ArrowUp aria-hidden />
          {t("pages:database.row.moveUp")}
          <MenuShortcut aria-hidden className="pointer-coarse:hidden">
            Alt+Shift+↑
          </MenuShortcut>
        </MenuItem>
        <MenuItem disabled={!canMoveDown} onClick={() => onMove(1)}>
          <ArrowDown aria-hidden />
          {t("pages:database.row.moveDown")}
          <MenuShortcut aria-hidden className="pointer-coarse:hidden">
            Alt+Shift+↓
          </MenuShortcut>
        </MenuItem>
        {sorted && (
          <p className="px-2 py-1 text-muted-foreground text-xs">
            {t("pages:database.row.moveSorted")}
          </p>
        )}
        <MenuItem
          onClick={() => {
            if (!hasRowRoom()) return;
            update((data) => duplicateRow(data, row.id, { createdBy: userId }));
          }}
        >
          <Copy aria-hidden />
          {t("pages:database.row.duplicate")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          variant="destructive"
          onClick={() =>
            undoable(
              (data) => deleteRows(data, [row.id]),
              t("pages:database.row.deleted"),
            )
          }
        >
          <Rows3 aria-hidden />
          {t("pages:database.row.delete")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function BodyCell({
  property,
  row,
  active,
  editing,
  onActivate,
  onEdit,
  onDone,
}: {
  property: DatabaseProperty;
  row: DatabaseRow;
  active: boolean;
  editing: Editing | null;
  onActivate: () => void;
  onEdit: () => void;
  onDone: (exit: EditorExit) => void;
}) {
  const { t } = useTranslation();
  const { editable, openRowPage, canOpenRowPage, expandRow } = useDatabase();
  const ref = useRef<HTMLTableCellElement | null>(null);
  const isEditing = Boolean(editing);
  const inline = editsInline(property);
  const isTitle = property.type === "title";

  return (
    <td
      ref={ref}
      // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a cell of the editable grid
      role="gridcell"
      tabIndex={-1}
      aria-selected={active}
      className={cn(
        "margaya-db-td",
        active && "is-active",
        isEditing && inline && "is-editing",
      )}
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).closest("button, a, input")) return;
        if (
          active &&
          editable &&
          property.type !== "checkbox" &&
          property.type !== "createdTime"
        ) {
          // The browser would focus the grid after this, taking focus from
          // the editor's field (a picker's search box) as it opens.
          event.preventDefault();
          onEdit();
        } else {
          // Focus goes to the grid now (not later), so a quick second
          // click that opens an editor keeps it.
          event.preventDefault();
          onActivate();
        }
      }}
      onDoubleClick={() => editable && onEdit()}
    >
      {isEditing && inline ? (
        <CellEditor
          property={property}
          row={row}
          anchor={ref}
          initialText={editing?.initialText}
          onDone={onDone}
        />
      ) : (
        <div className="margaya-db-cell-value">
          <CellDisplay property={property} row={row} />
          {isTitle && (
            <span className="margaya-db-title-actions">
              {row.pageId ? (
                <button
                  type="button"
                  className="margaya-db-open-page"
                  onClick={() => openRowPage(row)}
                  aria-label={t("pages:database.row.openPage")}
                  title={t("pages:database.row.openPage")}
                >
                  <FileText className="size-3.5" aria-hidden />
                </button>
              ) : (
                canOpenRowPage(row) && (
                  <button
                    type="button"
                    className="margaya-db-open-page is-hover"
                    onClick={() => openRowPage(row)}
                    aria-label={t("pages:database.row.openPage")}
                    title={t("pages:database.row.openPage")}
                  >
                    <FileText className="size-3.5" aria-hidden />
                  </button>
                )
              )}
              <button
                type="button"
                className="margaya-db-open-page is-hover"
                onClick={() => expandRow(row.id)}
                aria-label={t("pages:database.row.expand")}
                title={t("pages:database.row.expand")}
              >
                <Maximize2 className="size-3.5" aria-hidden />
              </button>
            </span>
          )}
        </div>
      )}
      {isEditing && !inline && (
        <CellEditor
          property={property}
          row={row}
          anchor={ref}
          onDone={onDone}
        />
      )}
    </td>
  );
}

// ---------------------------------------------------------------------------
// Footer

function formatStat(
  stat: DatabaseStat,
  value: number | null,
  property: DatabaseProperty,
  locale: string,
): string {
  if (value === null) return "–";
  const kind = statKind(stat);
  if (kind === "percent") {
    return new Intl.NumberFormat(locale, {
      style: "percent",
      maximumFractionDigits: 1,
    }).format(value / 100);
  }
  if (kind === "value" && property.type === "number") {
    return formatDatabaseNumber(value, property, locale);
  }
  if (kind === "value" && property.type === "progress") {
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)}%`;
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
    value,
  );
}

function FooterCell({
  property,
  view,
  rows,
}: {
  property: DatabaseProperty;
  view: DatabaseView;
  rows: DatabaseRow[];
}) {
  const { t } = useTranslation();
  const { editable, update, locale } = useDatabase();
  const stat = view.columns[property.id]?.stat ?? null;
  const value = stat ? computeStat(property, rows, stat) : null;
  const text = stat ? formatStat(stat, value, property, locale) : "";
  const content = stat ? (
    <>
      <span className="text-muted-foreground">{statLabel(t, stat)}</span>
      <span className="font-medium tabular-nums">{text}</span>
    </>
  ) : (
    editable && (
      <span className="margaya-db-footer-hint">
        {t("pages:database.stats.calculate")}
      </span>
    )
  );
  return (
    <td className="margaya-db-tf">
      {editable ? (
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                className="margaya-db-footer-button"
                aria-label={t("pages:database.stats.menu", {
                  name: property.name,
                })}
              />
            }
          >
            {content}
          </MenuTrigger>
          <MenuPopup align="start" className="w-52">
            <MenuItem
              onClick={() =>
                update((data) =>
                  setColumn(data, view.id, property.id, { stat: null }),
                )
              }
            >
              {t("pages:database.stats.none")}
            </MenuItem>
            {statsFor(property.type).map((option) => (
              <MenuItem
                key={option}
                onClick={() =>
                  update((data) =>
                    setColumn(data, view.id, property.id, { stat: option }),
                  )
                }
              >
                {statLabel(t, option)}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : (
        <span className="margaya-db-footer-button">{content}</span>
      )}
    </td>
  );
}

// ---------------------------------------------------------------------------
// The table

/**
 * The table view: resizable, reorderable columns, inline cell editing with
 * arrow-key navigation (Enter or typing edits, Escape stops, Tab moves on,
 * Delete clears), row menus, optional groups and a statistics footer.
 */
export function DatabaseTable({
  view,
  rows,
}: {
  view: DatabaseView;
  rows: DatabaseRow[];
}) {
  const { t } = useTranslation();
  const { data, update, editable, userId, titleEditRowId, editRowTitle } =
    useDatabase();
  const hasRowRoom = useRowRoom();
  const [active, setActive] = useState<ActiveCell | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [liveWidths, setLiveWidths] = useState<Record<string, number>>({});
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const gridRef = useRef<HTMLTableElement | null>(null);

  const columns = useMemo(
    () =>
      orderedColumns(data, view).filter(
        (property) => !view.columns[property.id]?.hidden,
      ),
    [data, view],
  );
  const groups = useMemo(() => groupRows(data, view, rows), [data, view, rows]);
  const groupProperty = data.properties.find(
    (p) => p.id === view.groupBy?.propertyId,
  );
  const navigableRows = useMemo(() => {
    if (!groups) return rows;
    const seen = new Set<string>();
    const out: DatabaseRow[] = [];
    for (const group of groups) {
      if (collapsed.has(group.key)) continue;
      for (const row of group.rows) {
        // A row in several groups is reached once, in its first group.
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        out.push(row);
      }
    }
    return out;
  }, [groups, rows, collapsed]);

  // On a narrow screen the name column fits the block, so its open-row
  // buttons at the end stay in sight without scrolling sideways.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [available, setAvailable] = useState<number | null>(null);
  useEffect(() => {
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const measure = () => setAvailable(scroller.clientWidth || null);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scroller]);
  const titleId = columns[0]?.id;
  const widthOf = (property: DatabaseProperty) => {
    const width = liveWidths[property.id] ?? columnWidth(view, property);
    if (property.id !== titleId || !available) return width;
    return Math.max(
      DATABASE_LIMITS.columnWidth.min,
      Math.min(width, available - GUTTER_WIDTH - 24),
    );
  };

  // Pointer only: from the keyboard, columns move with the header menu
  // (Enter on a header opens it).
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const onColumnDrop = ({ active: dragged, over }: DragEndEvent) => {
    if (!over || dragged.id === over.id) return;
    const from = columns.findIndex((c) => c.id === dragged.id);
    const to = columns.findIndex((c) => c.id === over.id);
    if (from === -1 || to < 1) return;
    update((current) =>
      moveColumn(
        current,
        view.id,
        String(dragged.id),
        to > from
          ? { afterId: String(over.id) }
          : { beforeId: String(over.id) },
      ),
    );
  };

  const editingRef = useRef(editing);
  editingRef.current = editing;
  // After an editor closes; skipped when another one opened meanwhile, or
  // when it closed because the person clicked somewhere else on the page.
  const focusGrid = () =>
    requestAnimationFrame(() => {
      if (editingRef.current) return;
      const grid = gridRef.current;
      if (!grid) return;
      const focused = document.activeElement;
      const elsewhere =
        focused &&
        focused !== document.body &&
        focused.isConnected &&
        !grid.contains(focused);
      if (!elsewhere) grid.focus({ preventScroll: true });
    });

  const move = (rowDelta: number, colDelta: number) => {
    if (!active) {
      const first = navigableRows[0];
      const column = columns[0];
      if (first && column)
        setActive({ rowId: first.id, propertyId: column.id });
      return;
    }
    const rowIndex = navigableRows.findIndex((r) => r.id === active.rowId);
    const colIndex = columns.findIndex((c) => c.id === active.propertyId);
    let nextCol = colIndex + colDelta;
    let nextRow = rowIndex + rowDelta;
    if (nextCol >= columns.length) {
      nextCol = 0;
      nextRow += 1;
    } else if (nextCol < 0) {
      nextCol = columns.length - 1;
      nextRow -= 1;
    }
    const row =
      navigableRows[Math.max(0, Math.min(navigableRows.length - 1, nextRow))];
    const column = columns[Math.max(0, Math.min(columns.length - 1, nextCol))];
    if (row && column) setActive({ rowId: row.id, propertyId: column.id });
  };

  const addRowAt = (
    placement: { afterId?: string; beforeId?: string } = {},
    group?: RowGroup,
  ) => {
    if (!hasRowRoom()) return;
    const id = newDatabaseId();
    const cells: Record<string, ReturnType<typeof rowValue>> = {};
    if (group && groupProperty) {
      cells[groupProperty.id] = valueForGroupMove(
        groupProperty,
        null,
        null,
        group,
      );
    }
    update((current) =>
      addRow(current, { id, cells, createdBy: userId, ...placement }),
    );
    const title = columns[0];
    if (title) {
      setActive({ rowId: id, propertyId: title.id });
      setEditing({ rowId: id, propertyId: title.id });
    }
  };

  // A row added from the toolbar: its title cell opens for typing.
  const titleColumnId = columns[0]?.id;
  useEffect(() => {
    if (!titleEditRowId || !titleColumnId) return;
    if (!rows.some((row) => row.id === titleEditRowId)) return;
    setActive({ rowId: titleEditRowId, propertyId: titleColumnId });
    setEditing({ rowId: titleEditRowId, propertyId: titleColumnId });
    editRowTitle(null);
  }, [titleEditRowId, titleColumnId, rows, editRowTitle]);

  // Rows move by hand only in the manual order (no sort), among what the
  // table shows: the whole list, or the row's group.
  const sorted = view.sorts.length > 0;
  const moveRowAt = (rowId: string, offset: -1 | 1) => {
    if (sorted) return;
    const siblings =
      groups?.find((group) => group.rows.some((r) => r.id === rowId))?.rows ??
      rows;
    update((current) => moveRowBy(current, siblings, rowId, offset));
  };

  const onDone = (exit: EditorExit) => {
    setEditing(null);
    if (exit === "down") move(1, 0);
    else if (exit === "up") move(-1, 0);
    else if (exit === "right") move(0, 1);
    else if (exit === "left") move(0, -1);
    focusGrid();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (editing || event.target !== gridRef.current) return;
    const property = columns.find((c) => c.id === active?.propertyId);
    const row = data.rows.find((r) => r.id === active?.rowId);
    // Alt+Shift+arrows move the picked row or column, like a page table.
    if (
      editable &&
      active &&
      event.altKey &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      event.key.startsWith("Arrow")
    ) {
      event.preventDefault();
      if (event.key === "ArrowUp") moveRowAt(active.rowId, -1);
      else if (event.key === "ArrowDown") moveRowAt(active.rowId, 1);
      else {
        const offset = event.key === "ArrowLeft" ? -1 : 1;
        update((current) =>
          moveColumnBy(current, view.id, active.propertyId, offset),
        );
      }
      return;
    }
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1, 0);
        return;
      case "ArrowUp":
        event.preventDefault();
        move(-1, 0);
        return;
      case "ArrowRight":
        event.preventDefault();
        move(0, 1);
        return;
      case "ArrowLeft":
        event.preventDefault();
        move(0, -1);
        return;
      case "Tab": {
        if (!active) return;
        // Past the last cell (or before the first) Tab leaves the grid, so
        // the keyboard is never trapped in it.
        const rowIndex = navigableRows.findIndex((r) => r.id === active.rowId);
        const colIndex = columns.findIndex((c) => c.id === active.propertyId);
        const atEnd = event.shiftKey
          ? rowIndex <= 0 && colIndex <= 0
          : rowIndex === navigableRows.length - 1 &&
            colIndex === columns.length - 1;
        if (atEnd) {
          setActive(null);
          return;
        }
        event.preventDefault();
        move(0, event.shiftKey ? -1 : 1);
        return;
      }
      case "Escape":
        setActive(null);
        return;
    }
    if (!editable || !active || !property || !row) return;
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      if (property.type === "checkbox") {
        update((current) =>
          setCell(
            current,
            row.id,
            property.id,
            rowValue(row, property) !== true,
          ),
        );
      } else if (property.type !== "createdTime") {
        setEditing(active);
      }
      return;
    }
    if (event.key === " " && property.type === "checkbox") {
      event.preventDefault();
      update((current) =>
        setCell(current, row.id, property.id, rowValue(row, property) !== true),
      );
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      if (property.type !== "createdTime") {
        update((current) => setCell(current, row.id, property.id, null));
      }
      return;
    }
    if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      editsInline(property)
    ) {
      event.preventDefault();
      setEditing({ ...active, initialText: event.key });
    }
  };

  const renderRow = (
    row: DatabaseRow,
    siblings: DatabaseRow[],
    group?: RowGroup,
  ) => {
    const index = siblings.findIndex((r) => r.id === row.id);
    return (
      <tr key={`${group?.key ?? ""}:${row.id}`} className="margaya-db-tr">
        <td className="margaya-db-gutter">
          {editable && (
            <RowMenu
              row={row}
              onInsert={(placement) =>
                addRowAt(
                  placement === "above"
                    ? { beforeId: row.id }
                    : { afterId: row.id },
                  group,
                )
              }
              onMove={(offset) => moveRowAt(row.id, offset)}
              canMoveUp={!sorted && index > 0}
              canMoveDown={
                !sorted && index !== -1 && index < siblings.length - 1
              }
              sorted={sorted}
            />
          )}
        </td>
        {columns.map((property) => {
          const isActive =
            active?.rowId === row.id && active.propertyId === property.id;
          const isEditing =
            editing?.rowId === row.id && editing.propertyId === property.id
              ? editing
              : null;
          return (
            <BodyCell
              key={property.id}
              property={property}
              row={row}
              active={isActive}
              editing={isEditing}
              onActivate={() => {
                setActive({ rowId: row.id, propertyId: property.id });
                gridRef.current?.focus({ preventScroll: true });
              }}
              onEdit={() => {
                if (
                  property.type === "createdTime" ||
                  property.type === "checkbox"
                )
                  return;
                setActive({ rowId: row.id, propertyId: property.id });
                setEditing({ rowId: row.id, propertyId: property.id });
              }}
              onDone={onDone}
            />
          );
        })}
      </tr>
    );
  };

  const span = columns.length + 1;
  const addRowButton = (group?: RowGroup) =>
    editable && (
      <tr>
        <td colSpan={span}>
          <button
            type="button"
            className="margaya-db-add-row"
            onClick={() => addRowAt({}, group)}
          >
            <Plus className="size-3.5" aria-hidden />
            {t("pages:database.row.add")}
          </button>
        </td>
      </tr>
    );
  const tableWidth =
    GUTTER_WIDTH +
    columns.reduce((sum, property) => sum + widthOf(property), 0);

  return (
    <div ref={setScroller} className="margaya-db-scroll">
      {/* Outside the table: the drag context adds its own live region. */}
      <DndContext
        accessibility={DND_ACCESSIBILITY}
        sensors={sensors}
        modifiers={[restrictToHorizontalAxis]}
        onDragEnd={onColumnDrop}
      >
        <table
          ref={gridRef}
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: an editable grid; the arrow keys move between its cells
          role="grid"
          tabIndex={0}
          aria-label={data.title || t("pages:database.ariaLabel")}
          className="margaya-db-table"
          style={{ width: tableWidth }}
          onKeyDown={onKeyDown}
          onFocus={(event) => {
            // Tabbing in picks the first cell, so focus always shows.
            // (A click picks its cell first; this keeps that one.)
            if (event.target !== event.currentTarget) return;
            const first = navigableRows[0];
            const column = columns[0];
            if (first && column)
              setActive(
                (current) =>
                  current ?? { rowId: first.id, propertyId: column.id },
              );
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              if (!editing) setActive(null);
            }
          }}
        >
          <colgroup>
            <col style={{ width: GUTTER_WIDTH }} />
            {columns.map((property) => (
              <col key={property.id} style={{ width: widthOf(property) }} />
            ))}
          </colgroup>
          <thead>
            <tr className="margaya-db-tr margaya-db-head">
              <td className="margaya-db-gutter" />
              <SortableContext
                items={columns.map((c) => c.id)}
                strategy={horizontalListSortingStrategy}
              >
                {columns.map((property) => (
                  <HeaderCell
                    key={property.id}
                    property={property}
                    view={view}
                    width={widthOf(property)}
                    onResize={(width) =>
                      setLiveWidths((current) => ({
                        ...current,
                        [property.id]: width,
                      }))
                    }
                    onResizeEnd={(width) => {
                      update((current) =>
                        setColumn(current, view.id, property.id, { width }),
                      );
                      setLiveWidths((current) => {
                        const next = { ...current };
                        delete next[property.id];
                        return next;
                      });
                    }}
                  />
                ))}
              </SortableContext>
            </tr>
          </thead>

          {groups && groupProperty ? (
            groups.map((group) => {
              const isCollapsed = collapsed.has(group.key);
              return (
                <tbody key={group.key} className="margaya-db-group">
                  <tr>
                    <th
                      scope="rowgroup"
                      colSpan={span}
                      className="margaya-db-group-head"
                    >
                      <span className="margaya-db-group-title">
                        <button
                          type="button"
                          className="margaya-db-icon-button"
                          aria-expanded={!isCollapsed}
                          aria-label={t("pages:database.group.toggle")}
                          onClick={() =>
                            setCollapsed((current) => {
                              const next = new Set(current);
                              if (next.has(group.key)) next.delete(group.key);
                              else next.add(group.key);
                              return next;
                            })
                          }
                        >
                          {isCollapsed ? (
                            <ChevronRight className="size-3.5" aria-hidden />
                          ) : (
                            <ChevronDown className="size-3.5" aria-hidden />
                          )}
                        </button>
                        <GroupLabel
                          property={groupProperty}
                          group={group}
                          view={view}
                        />
                        <span className="text-muted-foreground text-xs tabular-nums">
                          {group.rows.length}
                        </span>
                      </span>
                    </th>
                  </tr>
                  {!isCollapsed && (
                    <>
                      {group.rows.map((row) =>
                        renderRow(row, group.rows, group),
                      )}
                      {groupProperty.type !== "createdTime" &&
                        addRowButton(group)}
                    </>
                  )}
                </tbody>
              );
            })
          ) : (
            <tbody>
              {rows.map((row) => renderRow(row, rows))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={span} className="margaya-db-empty">
                    {data.rows.length === 0
                      ? t("pages:database.noRows")
                      : t("pages:database.empty")}
                  </td>
                </tr>
              )}
              {addRowButton()}
            </tbody>
          )}

          <tfoot>
            <tr className="margaya-db-tr margaya-db-foot">
              <td className="margaya-db-gutter" />
              {columns.map((property) => (
                <FooterCell
                  key={property.id}
                  property={property}
                  view={view}
                  rows={rows}
                />
              ))}
            </tr>
          </tfoot>
        </table>
      </DndContext>
    </div>
  );
}
