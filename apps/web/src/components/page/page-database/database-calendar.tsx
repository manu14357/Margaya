import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  type DatabaseRow,
  type DatabaseView,
  newDatabaseId,
  newProperty,
  positionAfterAll,
  rowValue,
} from "@margaya/editor-schema";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Pencil,
  Plus,
} from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@/components/ui/menu";
import { cn } from "@/lib/cn";
import {
  type CalendarEntry,
  calendarEntries,
  draggedSpan,
  monthGrid,
  monthOf,
  shiftMonth,
  type WeekSegment,
  weekSegments,
} from "@/lib/page-database/calendar";
import { addRow, setCell, updateView } from "@/lib/page-database/ops";
import { localDay } from "@/lib/page-database/query";
import { useUserPreferencesStore } from "@/store/user-preferences";
import { formatDay, parseDay } from "./database-cells";
import { DND_ACCESSIBILITY, useDatabase } from "./database-context";
import { propertyTypeLabel } from "./database-labels";
import {
  RowTitleInput,
  useFocusAfterNaming,
  useOpenOrRename,
} from "./database-row-title";
import { useRowRoom } from "./use-row-room";

type DragKind = "move" | "start" | "end";

type DragData = { kind: DragKind; rowId: string; segmentStart: string };

/**
 * Lines of bars a week shows before "Show more": hundreds of bars make the
 * month unreadable, and slow enough to lock the page.
 */
const WEEK_LANES = 8;

/** What a drag in progress would make of an entry. */
type Preview = { rowId: string; start: string; end: string };

const NO_DAYS: string[] = [];

// The day under the pointer, else the one the dragged bar overlaps most.
const dayCollision: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length > 0 ? within : rectIntersection(args);
};

function ResizeHandle({
  id,
  data,
  edge,
  label,
}: {
  id: string;
  data: DragData;
  edge: "start" | "end";
  label: string;
}) {
  const drag = useDraggable({ id, data });
  return (
    <span
      ref={drag.setNodeRef}
      className={cn("margaya-db-span-handle", `is-${edge}`)}
      title={label}
      aria-hidden
      {...drag.listeners}
    />
  );
}

function Bar({
  segment,
  week,
  movable,
  resizable,
  dragging,
  compact,
}: {
  segment: WeekSegment;
  week: string;
  movable: boolean;
  resizable: boolean;
  dragging: boolean;
  /** A narrow calendar: a thin strip, listed with its name below. */
  compact: boolean;
}) {
  const { t } = useTranslation();
  const { data, editable, expandRow, titleEditRowId, editRowTitle } =
    useDatabase();
  const { entry } = segment;
  const naming = editable && titleEditRowId === entry.row.id && !compact;
  const segmentStart = entry.start < week ? week : entry.start;
  const drag = useDraggable({
    id: `move|${entry.row.id}|${week}`,
    data: { kind: "move", rowId: entry.row.id, segmentStart } as DragData,
    disabled: !movable || naming || compact,
  });
  const open = useOpenOrRename(entry.row.id);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  useFocusAfterNaming(naming, buttonRef);
  const title = data.properties[0];
  const value = title ? rowValue(entry.row, title) : null;
  const label = typeof value === "string" && value ? value : "";
  const untitled = t("pages:database.row.untitled");
  const span =
    entry.start === entry.end
      ? entry.start
      : t("pages:database.calendar.span", {
          start: entry.start,
          end: entry.end,
        });
  const style: CSSProperties = {
    gridColumn: `${segment.startColumn + 1} / ${segment.endColumn + 2}`,
    gridRow: segment.lane + 1,
    ...(drag.transform
      ? {
          transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)`,
        }
      : {}),
  };
  if (compact) {
    return (
      <div
        className={cn(
          "margaya-db-span is-strip",
          segment.continuesBefore && "continues-before",
          segment.continuesAfter && "continues-after",
        )}
        style={style}
        aria-hidden
      />
    );
  }
  const listeners = drag.listeners;
  return (
    <div
      className={cn(
        "margaya-db-span",
        segment.continuesBefore && "continues-before",
        segment.continuesAfter && "continues-after",
        (drag.isDragging || dragging) && "is-dragging",
      )}
      style={style}
    >
      {naming ? (
        <RowTitleInput
          row={entry.row}
          onDone={() => editRowTitle(null)}
          className="margaya-db-span-input"
        />
      ) : (
        <>
          {resizable && !segment.continuesBefore && (
            <ResizeHandle
              id={`start|${entry.row.id}|${week}`}
              data={{ kind: "start", rowId: entry.row.id, segmentStart }}
              edge="start"
              label={t("pages:database.calendar.resizeStart")}
            />
          )}
          <button
            ref={(element) => {
              buttonRef.current = element;
              drag.setNodeRef(element);
            }}
            type="button"
            className="margaya-db-entry"
            {...drag.attributes}
            {...listeners}
            onClick={open.onClick}
            onDoubleClick={open.onDoubleClick}
            onKeyDown={(event) => {
              if (open.onKeyDown(event)) return;
              listeners?.onKeyDown?.(event);
            }}
            aria-roledescription={undefined}
            aria-label={`${label || untitled}, ${span}`}
            title={editable ? t("pages:database.row.openOrRename") : undefined}
          >
            <span className={cn("truncate", !label && "text-muted-foreground")}>
              {label || untitled}
            </span>
          </button>
          <button
            type="button"
            className="margaya-db-entry-open"
            aria-label={t(
              editable
                ? "pages:database.row.rename"
                : "pages:database.row.expand",
            )}
            title={t(
              editable
                ? "pages:database.row.rename"
                : "pages:database.row.expand",
            )}
            onClick={() =>
              editable ? editRowTitle(entry.row.id) : expandRow(entry.row.id)
            }
          >
            {editable ? (
              <Pencil className="size-3" aria-hidden />
            ) : (
              <Maximize2 className="size-3" aria-hidden />
            )}
          </button>
          {resizable && !segment.continuesAfter && (
            <ResizeHandle
              id={`end|${entry.row.id}|${week}`}
              data={{ kind: "end", rowId: entry.row.id, segmentStart }}
              edge="end"
              label={t("pages:database.calendar.resizeEnd")}
            />
          )}
        </>
      )}
    </div>
  );
}

function Day({
  day,
  inMonth,
  today,
  previewed,
  movable,
  canAdd,
  locale,
  onAdd,
  compact,
  selected,
  onSelect,
}: {
  day: string;
  inMonth: boolean;
  today: boolean;
  previewed: boolean;
  movable: boolean;
  canAdd: boolean;
  locale: string;
  onAdd: (day: string) => void;
  compact: boolean;
  selected: boolean;
  onSelect: (day: string) => void;
}) {
  const { t } = useTranslation();
  const drop = useDroppable({ id: day, disabled: !movable || compact });
  const date = parseDay(day);
  const label = new Intl.DateTimeFormat(locale, { dateStyle: "full" }).format(
    date,
  );
  return (
    <div
      ref={drop.setNodeRef}
      className={cn(
        "margaya-db-day",
        !inMonth && "is-outside",
        today && "is-today",
        compact && selected && "is-selected",
        (drop.isOver || previewed) && "is-over",
      )}
    >
      {compact ? (
        // On a narrow calendar a whole day is one tap target: it lists
        // that day's entries under the month.
        <button
          type="button"
          className="margaya-db-day-select"
          aria-pressed={selected}
          aria-label={t("pages:database.calendar.showDay", { date: label })}
          onClick={() => onSelect(day)}
        >
          <span className="margaya-db-day-number">{date.getDate()}</span>
        </button>
      ) : (
        <div className="margaya-db-day-head">
          <span className="margaya-db-day-number" aria-hidden>
            {date.getDate()}
          </span>
          <span className="sr-only">{label}</span>
          {canAdd && (
            <button
              type="button"
              className="margaya-db-icon-button margaya-db-day-add"
              aria-label={t("pages:database.calendar.addOn", { date: label })}
              onClick={() => onAdd(day)}
            >
              <Plus className="size-3" aria-hidden />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** One entry of the day list a narrow calendar shows under the month. */
function AgendaItem({
  entry,
  locale,
}: {
  entry: CalendarEntry;
  locale: string;
}) {
  const { t } = useTranslation();
  const { data, editable, expandRow, titleEditRowId, editRowTitle } =
    useDatabase();
  const naming = editable && titleEditRowId === entry.row.id;
  const open = useOpenOrRename(entry.row.id);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  useFocusAfterNaming(naming, buttonRef);
  const title = data.properties[0];
  const value = title ? rowValue(entry.row, title) : null;
  const label = typeof value === "string" && value ? value : "";
  const span =
    entry.start === entry.end
      ? null
      : t("pages:database.calendar.span", {
          start: formatDay(entry.start, locale),
          end: formatDay(entry.end, locale),
        });
  return (
    <li className="margaya-db-agenda-item m-0">
      {naming ? (
        <RowTitleInput row={entry.row} onDone={() => editRowTitle(null)} />
      ) : (
        <>
          <button
            ref={buttonRef}
            type="button"
            className="margaya-db-agenda-open"
            title={editable ? t("pages:database.row.openOrRename") : undefined}
            onClick={open.onClick}
            onDoubleClick={open.onDoubleClick}
            onKeyDown={open.onKeyDown}
          >
            <span className={cn("truncate", !label && "text-muted-foreground")}>
              {label || t("pages:database.row.untitled")}
            </span>
            {span && (
              <span className="shrink-0 text-muted-foreground text-xs">
                {span}
              </span>
            )}
          </button>
          <button
            type="button"
            className="margaya-db-icon-button"
            aria-label={t(
              editable
                ? "pages:database.row.rename"
                : "pages:database.row.expand",
            )}
            title={t(
              editable
                ? "pages:database.row.rename"
                : "pages:database.row.expand",
            )}
            onClick={() =>
              editable ? editRowTitle(entry.row.id) : expandRow(entry.row.id)
            }
          >
            {editable ? (
              <Pencil className="size-3.5" aria-hidden />
            ) : (
              <Maximize2 className="size-3.5" aria-hidden />
            )}
          </button>
        </>
      )}
    </li>
  );
}

/** The rows without a date, reachable from the calendar's header. */
function UndatedRows({ rows }: { rows: DatabaseRow[] }) {
  const { t } = useTranslation();
  const { data, expandRow } = useDatabase();
  const title = data.properties[0];
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            className="margaya-db-text-button margaya-db-undated"
          />
        }
      >
        {t("pages:database.calendar.undated", { count: rows.length })}
        <ChevronDown className="size-3.5" aria-hidden />
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80 w-64">
        <MenuGroup>
          <MenuGroupLabel>
            {t("pages:database.calendar.undatedHelp")}
          </MenuGroupLabel>
          {rows.map((row) => {
            const value = title ? rowValue(row, title) : null;
            const label = typeof value === "string" && value ? value : "";
            return (
              <MenuItem key={row.id} onClick={() => expandRow(row.id)}>
                <span
                  className={cn("truncate", !label && "text-muted-foreground")}
                >
                  {label || t("pages:database.row.untitled")}
                </span>
              </MenuItem>
            );
          })}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

/** Below this width the month shows strips and a list of the chosen day. */
const COMPACT_WIDTH = 560;

function useCompact(element: HTMLElement | null) {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => setCompact(element.clientWidth < COMPACT_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return compact;
}

/**
 * The calendar view: a month grid placing rows on the days of a date
 * property, spanning to an end date when the view has one. Drag an entry
 * to move it (both dates shift), drag its edges to change its start or
 * end, add a row on a day from its + button and name it in place.
 */
export function DatabaseCalendar({
  view,
  rows,
}: {
  view: DatabaseView;
  rows: Parameters<typeof calendarEntries>[1];
}) {
  const { t } = useTranslation();
  const {
    data,
    update,
    editable,
    locale,
    userId,
    titleEditRowId,
    editRowTitle,
    expandRow,
  } = useDatabase();
  const hasRowRoom = useRowRoom();
  const weekStart = useUserPreferencesStore((state) => state.weekStartsOn);
  const todayDay = localDay(new Date());
  const [month, setMonth] = useState(monthOf(todayDay));
  const [preview, setPreview] = useState<Preview | null>(null);
  const dragFrom = useRef<string | null>(null);
  const property = data.properties.find((p) => p.id === view.dateProperty);
  const endProperty = data.properties.find(
    (p) => p.id === view.endDateProperty && p.type === "date",
  );
  const movable = editable && property?.type === "date";
  const resizable = movable && Boolean(endProperty);
  const entries = useMemo(
    () => calendarEntries(data, rows, view),
    [data, rows, view],
  );
  const weeks = useMemo(
    () => monthGrid(month, new Map(), weekStart),
    [month, weekStart],
  );
  const layouts = useMemo(
    () =>
      weeks.map((week) =>
        weekSegments(
          week.map((cell) => cell.day),
          entries,
        ),
      ),
    [weeks, entries],
  );
  const undated = useMemo(() => {
    const dated = new Set(entries.map((entry) => entry.row.id));
    return rows.filter((row) => !dated.has(row.id));
  }, [entries, rows]);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const compact = useCompact(root);
  const [selectedDay, setSelectedDay] = useState(todayDay);
  // First days of the weeks shown whole although they are crowded.
  const [openWeeks, setOpenWeeks] = useState<ReadonlySet<string>>(new Set());
  const goToMonth = (next: string) => {
    setMonth(next);
    setSelectedDay(monthOf(todayDay) === next ? todayDay : `${next}-01`);
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  // A row being named shows in its month; one without a date can't show
  // here, so it is named in the row dialog.
  useEffect(() => {
    if (!titleEditRowId) return;
    const entry = entries.find((e) => e.row.id === titleEditRowId);
    if (entry) {
      if (monthOf(entry.start) !== month && monthOf(entry.end) !== month) {
        setMonth(monthOf(entry.start));
      }
      // A narrow calendar names it in the list of its day.
      setSelectedDay(entry.start);
      return;
    }
    if (rows.some((row) => row.id === titleEditRowId)) {
      editRowTitle(null);
      expandRow(titleEditRowId);
    }
  }, [titleEditRowId, entries, rows, month, editRowTitle, expandRow]);

  if (!property) {
    const dates = data.properties.filter(
      (p) => p.type === "date" || p.type === "createdTime",
    );
    return (
      <div className="margaya-db-empty flex flex-col items-start gap-2">
        <p>{t("pages:database.calendar.needsDate")}</p>
        {editable && (
          <div className="flex flex-wrap gap-1">
            {dates.map((p) => (
              <button
                key={p.id}
                type="button"
                className="margaya-db-chip-button"
                onClick={() =>
                  update((current) =>
                    updateView(current, view.id, { dateProperty: p.id }),
                  )
                }
              >
                {p.name || propertyTypeLabel(t, p.type)}
              </button>
            ))}
            {dates.length === 0 && (
              <button
                type="button"
                className="margaya-db-text-button"
                onClick={() =>
                  update((current) => {
                    const id = newDatabaseId();
                    const date = newProperty(
                      "date",
                      t("pages:database.defaults.date"),
                      positionAfterAll(current.properties),
                      id,
                    );
                    return updateView(
                      { ...current, properties: [...current.properties, date] },
                      view.id,
                      { dateProperty: id },
                    );
                  })
                }
              >
                <Plus className="size-3.5" aria-hidden />
                {t("pages:database.calendar.addDate")}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  const weekdays = (weeks[0] ?? []).map((cell) =>
    new Intl.DateTimeFormat(locale, { weekday: "short" }).format(
      parseDay(cell.day),
    ),
  );
  const title = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
  }).format(parseDay(`${month}-01`));

  const entryOf = (rowId: string) => entries.find((e) => e.row.id === rowId);

  const spanFor = (drag: DragData, overDay: string) => {
    const entry = entryOf(drag.rowId);
    if (!entry) return null;
    return draggedSpan(entry, drag.kind, dragFrom.current ?? overDay, overDay);
  };

  const onDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    const drag = active.data.current as DragData | undefined;
    if (!drag) return;
    dragFrom.current = drag.segmentStart;
    if (drag.kind !== "move") return;
    // The day of the bar that was picked up, so a long bar moves by the
    // days the pointer travelled, not from its first day.
    const entry = entryOf(drag.rowId);
    const point = activatorEvent as PointerEvent | null;
    const target = point?.target;
    const rect =
      target instanceof Element
        ? target.closest(".margaya-db-span")?.getBoundingClientRect()
        : undefined;
    if (!rect || !entry || !point || typeof point.clientX !== "number") return;
    const week = weeks.find((w) => w.some((c) => c.day === drag.segmentStart));
    const days = week?.map((c) => c.day) ?? NO_DAYS;
    const startIndex = days.indexOf(drag.segmentStart);
    const lastIndex = Math.max(
      startIndex,
      entry.end > (days.at(-1) ?? "")
        ? days.length - 1
        : days.indexOf(entry.end),
    );
    const columns = lastIndex - startIndex + 1;
    const offset = Math.floor(
      ((point.clientX - rect.left) / Math.max(1, rect.width)) * columns,
    );
    const picked =
      days[startIndex + Math.max(0, Math.min(columns - 1, offset))];
    if (picked) dragFrom.current = picked;
  };

  const onDragMove = ({ active, over }: DragMoveEvent) => {
    const drag = active.data.current as DragData | undefined;
    if (!drag || !over) {
      setPreview(null);
      return;
    }
    const next = spanFor(drag, String(over.id));
    setPreview((current) =>
      next &&
      (current?.rowId !== drag.rowId ||
        current.start !== next.start ||
        current.end !== next.end)
        ? { rowId: drag.rowId, ...next }
        : current,
    );
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setPreview(null);
    const drag = active.data.current as DragData | undefined;
    if (!drag || !over || !movable) return;
    const entry = entryOf(drag.rowId);
    const next = spanFor(drag, String(over.id));
    dragFrom.current = null;
    if (!entry || !next) return;
    if (next.start === entry.start && next.end === entry.end) return;
    update((current) => {
      let changed = current;
      if (next.start !== entry.start) {
        changed = setCell(changed, drag.rowId, property.id, next.start);
      }
      // A one-day entry keeps no end date when moved.
      if (endProperty && (entry.hasEnd || drag.kind !== "move")) {
        changed = setCell(
          changed,
          drag.rowId,
          endProperty.id,
          next.end === next.start && drag.kind === "move" && !entry.hasEnd
            ? null
            : next.end,
        );
      }
      return changed;
    });
  };

  const onAdd = (day: string) => {
    if (!hasRowRoom()) return;
    const id = newDatabaseId();
    update((current) =>
      addRow(current, { id, createdBy: userId, cells: { [property.id]: day } }),
    );
    editRowTitle(id);
  };

  const inPreview = (day: string) =>
    Boolean(preview && day >= preview.start && day <= preview.end);

  const dayEntries = compact
    ? entries.filter(
        (entry) => entry.start <= selectedDay && entry.end >= selectedDay,
      )
    : [];
  const selectedLabel = new Intl.DateTimeFormat(locale, {
    dateStyle: "full",
  }).format(parseDay(selectedDay));

  return (
    <div
      ref={setRoot}
      className={cn("margaya-db-calendar", compact && "is-compact")}
    >
      <div className="margaya-db-calendar-head">
        <h4 className="margaya-db-calendar-title m-0 whitespace-nowrap font-medium text-sm">
          {title}
        </h4>
        {/* Announced from the page body: a live region inside the editor
            breaks modal dialogs (see DND_ACCESSIBILITY). */}
        {typeof document !== "undefined" &&
          createPortal(
            <span className="sr-only" aria-live="polite">
              {title}
            </span>,
            document.body,
          )}
        {undated.length > 0 && <UndatedRows rows={undated} />}
        <div className="ms-auto flex items-center gap-1">
          <button
            type="button"
            className="margaya-db-icon-button"
            aria-label={t("pages:database.calendar.previous")}
            onClick={() => goToMonth(shiftMonth(month, -1))}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            className="margaya-db-text-button"
            onClick={() => goToMonth(monthOf(todayDay))}
          >
            {t("pages:database.calendar.today")}
          </button>
          <button
            type="button"
            className="margaya-db-icon-button"
            aria-label={t("pages:database.calendar.next")}
            onClick={() => goToMonth(shiftMonth(month, 1))}
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <DndContext
        accessibility={DND_ACCESSIBILITY}
        sensors={sensors}
        collisionDetection={dayCollision}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragCancel={() => {
          setPreview(null);
          dragFrom.current = null;
        }}
        onDragEnd={onDragEnd}
      >
        <div className="margaya-db-month">
          <div className="margaya-db-week margaya-db-weekdays" aria-hidden>
            {weekdays.map((weekday, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: seven fixed weekday slots
                key={index}
                className="margaya-db-weekday"
              >
                {weekday}
              </div>
            ))}
          </div>
          {weeks.map((week, index) => {
            const first = week[0]?.day ?? "";
            const layout = layouts[index] ?? { segments: [], lanes: 0 };
            const crowded = layout.lanes > WEEK_LANES;
            // A row being named must not hide behind "more".
            const whole =
              !crowded ||
              openWeeks.has(first) ||
              layout.segments.some(
                ({ entry, lane }) =>
                  lane >= WEEK_LANES && entry.row.id === titleEditRowId,
              );
            const segments = whole
              ? layout.segments
              : layout.segments.filter(({ lane }) => lane < WEEK_LANES);
            const hidden = layout.segments.length - segments.length;
            return (
              <div
                key={first}
                className="margaya-db-week-row"
                style={
                  {
                    "--db-lanes": whole ? layout.lanes : WEEK_LANES,
                  } as CSSProperties
                }
              >
                <div className="margaya-db-week">
                  {week.map((cell) => (
                    <Day
                      key={cell.day}
                      day={cell.day}
                      inMonth={cell.inMonth}
                      today={cell.day === todayDay}
                      previewed={inPreview(cell.day)}
                      movable={movable}
                      canAdd={movable}
                      locale={locale}
                      onAdd={onAdd}
                      compact={compact}
                      selected={cell.day === selectedDay}
                      onSelect={setSelectedDay}
                    />
                  ))}
                </div>
                {segments.length > 0 && (
                  <div className="margaya-db-week-spans">
                    {segments.map((segment) => (
                      <Bar
                        key={segment.entry.row.id}
                        segment={segment}
                        week={first}
                        movable={movable}
                        resizable={resizable}
                        dragging={preview?.rowId === segment.entry.row.id}
                        compact={compact}
                      />
                    ))}
                  </div>
                )}
                {crowded &&
                  !compact &&
                  (hidden > 0 || openWeeks.has(first)) && (
                    <button
                      type="button"
                      className="margaya-db-text-button margaya-db-week-more"
                      aria-expanded={hidden === 0}
                      onClick={() =>
                        setOpenWeeks((open) => {
                          const next = new Set(open);
                          if (!next.delete(first)) next.add(first);
                          return next;
                        })
                      }
                    >
                      {hidden > 0
                        ? t("pages:database.calendar.more", { count: hidden })
                        : t("pages:database.calendar.fewer")}
                    </button>
                  )}
              </div>
            );
          })}
        </div>
      </DndContext>
      {compact && (
        <section className="margaya-db-agenda" aria-label={selectedLabel}>
          <div className="margaya-db-agenda-head">
            <h5 className="m-0 min-w-0 truncate font-medium text-sm">
              {selectedLabel}
            </h5>
            {movable && (
              <button
                type="button"
                className="margaya-db-text-button ms-auto"
                onClick={() => onAdd(selectedDay)}
              >
                <Plus className="size-3.5" aria-hidden />
                {t("pages:database.calendar.addOnDay")}
              </button>
            )}
          </div>
          {dayEntries.length > 0 ? (
            <ul className="margaya-db-agenda-list m-0 list-none p-0">
              {dayEntries.map((entry) => (
                <AgendaItem key={entry.row.id} entry={entry} locale={locale} />
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-xs">
              {t("pages:database.calendar.nothingOnDay")}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
