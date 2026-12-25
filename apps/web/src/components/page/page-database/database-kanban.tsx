import {
  closestCorners,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type DatabaseProperty,
  type DatabaseRow,
  type DatabaseView,
  isEmptyCell,
  newDatabaseId,
  newProperty,
  positionAfterAll,
  rowValue,
} from "@margaya/editor-schema";
import { Maximize2, Pencil, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import {
  addRow,
  KANBAN_GROUP_TYPES,
  moveRow,
  orderedColumns,
  setCell,
  updateView,
} from "@/lib/page-database/ops";
import {
  groupRows,
  type RowGroup,
  valueForGroupMove,
} from "@/lib/page-database/query";
import { CellDisplay } from "./database-cells";
import { DND_ACCESSIBILITY, useDatabase } from "./database-context";
import { GroupLabel } from "./database-group-label";
import { propertyTypeLabel } from "./database-labels";
import {
  RowTitleInput,
  useFocusAfterNaming,
  useOpenOrRename,
} from "./database-row-title";
import { useRowRoom } from "./use-row-room";

const SEPARATOR = "::";
const COLUMN_PREFIX = "column";

function cardId(group: string, row: string) {
  return `${group}${SEPARATOR}${row}`;
}

function parseId(id: string): { group: string; row: string | null } {
  const [first = "", second = ""] = id.split(SEPARATOR);
  if (first === COLUMN_PREFIX) return { group: second, row: null };
  return { group: first, row: second };
}

function CardContent({
  row,
  fields,
  naming = false,
}: {
  row: DatabaseRow;
  fields: DatabaseProperty[];
  /** The title is being typed in place. */
  naming?: boolean;
}) {
  const { t } = useTranslation();
  const { data, editRowTitle } = useDatabase();
  const title = data.properties[0];
  const titleValue = title ? rowValue(row, title) : null;
  const shown = fields.filter((field) => !isEmptyCell(rowValue(row, field)));
  return (
    <>
      {naming ? (
        <RowTitleInput row={row} onDone={() => editRowTitle(null)} />
      ) : (
        <span className="margaya-db-card-title">
          {typeof titleValue === "string" && titleValue ? (
            titleValue
          ) : (
            <span className="text-muted-foreground">
              {t("pages:database.row.untitled")}
            </span>
          )}
        </span>
      )}
      {shown.length > 0 && (
        <span className="margaya-db-card-fields">
          {shown.map((field) => (
            <span key={field.id} className="margaya-db-card-field">
              <CellDisplay property={field} row={row} compact />
            </span>
          ))}
        </span>
      )}
    </>
  );
}

function Card({
  row,
  group,
  fields,
}: {
  row: DatabaseRow;
  group: string;
  fields: DatabaseProperty[];
}) {
  const { t } = useTranslation();
  const { editable, expandRow, titleEditRowId, editRowTitle } = useDatabase();
  const naming = editable && titleEditRowId === row.id;
  const sortable = useSortable({
    id: cardId(group, row.id),
    disabled: !editable || naming,
  });
  const open = useOpenOrRename(row.id);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  useFocusAfterNaming(naming, buttonRef);
  const listeners = sortable.listeners;
  return (
    <div
      ref={sortable.setNodeRef}
      className={cn("margaya-db-card", sortable.isDragging && "is-placeholder")}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
    >
      {naming ? (
        <div className="margaya-db-card-button">
          <CardContent row={row} fields={fields} naming />
        </div>
      ) : (
        <>
          <button
            ref={buttonRef}
            type="button"
            className="margaya-db-card-button"
            {...sortable.attributes}
            {...listeners}
            aria-roledescription={
              editable ? t("pages:database.kanban.card") : undefined
            }
            title={editable ? t("pages:database.row.openOrRename") : undefined}
            onClick={open.onClick}
            onDoubleClick={open.onDoubleClick}
            onKeyDown={(event) => {
              if (open.onKeyDown(event)) return;
              listeners?.onKeyDown?.(event);
            }}
          >
            <CardContent row={row} fields={fields} />
          </button>
          <button
            type="button"
            className="margaya-db-card-open"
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
              editable ? editRowTitle(row.id) : expandRow(row.id)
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
    </div>
  );
}

function Column({
  group,
  property,
  view,
  fields,
  onAdd,
}: {
  group: RowGroup;
  property: DatabaseProperty;
  view: DatabaseView;
  fields: DatabaseProperty[];
  onAdd: (group: RowGroup) => void;
}) {
  const { t } = useTranslation();
  const { editable } = useDatabase();
  const droppable = useDroppable({
    id: `${COLUMN_PREFIX}${SEPARATOR}${group.key}`,
    disabled: !editable,
  });
  return (
    <section
      className={cn("margaya-db-column", droppable.isOver && "is-over")}
      aria-label={group.label || t("pages:database.group.noValueShort")}
    >
      <header className="margaya-db-column-head">
        <GroupLabel property={property} group={group} view={view} />
        <span className="text-muted-foreground text-xs tabular-nums">
          {group.rows.length}
        </span>
        {editable && property.type !== "createdTime" && (
          <button
            type="button"
            className="margaya-db-icon-button ms-auto"
            aria-label={t("pages:database.kanban.addCard")}
            onClick={() => onAdd(group)}
          >
            <Plus className="size-3.5" aria-hidden />
          </button>
        )}
      </header>
      <div ref={droppable.setNodeRef} className="margaya-db-column-body">
        <SortableContext
          items={group.rows.map((row) => cardId(group.key, row.id))}
          strategy={verticalListSortingStrategy}
        >
          {group.rows.map((row) => (
            <Card key={row.id} row={row} group={group.key} fields={fields} />
          ))}
        </SortableContext>
        {editable && property.type !== "createdTime" && (
          <button
            type="button"
            className="margaya-db-add-row"
            onClick={() => onAdd(group)}
          >
            <Plus className="size-3.5" aria-hidden />
            {t("pages:database.kanban.addCard")}
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * The kanban view: one column per value of the grouping property (select,
 * multi-select, checkbox or member). Drag cards between columns to change
 * that value, or within one to reorder (when the view has no sort).
 */
export function DatabaseKanban({
  view,
  rows,
}: {
  view: DatabaseView;
  rows: DatabaseRow[];
}) {
  const { t } = useTranslation();
  const { data, update, editable, userId, editRowTitle } = useDatabase();
  const hasRowRoom = useRowRoom();
  const [dragging, setDragging] = useState<{ row: DatabaseRow } | null>(null);
  const property = data.properties.find(
    (p) => p.id === view.groupBy?.propertyId && KANBAN_GROUP_TYPES.has(p.type),
  );
  const groups = useMemo(
    () => (property ? (groupRows(data, view, rows) ?? []) : []),
    [data, view, rows, property],
  );
  const fields = useMemo(
    () =>
      orderedColumns(data, view)
        .slice(1)
        .filter(
          (field) =>
            !view.columns[field.id]?.hidden && field.id !== property?.id,
        ),
    [data, view, property],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Enter opens a card; Space picks it up.
      keyboardCodes: {
        start: ["Space"],
        cancel: ["Escape"],
        end: ["Space", "Enter"],
      },
    }),
  );

  if (!property) {
    const groupable = data.properties.filter((p) =>
      KANBAN_GROUP_TYPES.has(p.type),
    );
    return (
      <div className="margaya-db-empty flex flex-col items-start gap-2">
        <p>{t("pages:database.kanban.needsGroup")}</p>
        {editable &&
          (groupable.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {groupable.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="margaya-db-chip-button"
                  onClick={() =>
                    update((current) =>
                      updateView(current, view.id, {
                        groupBy: {
                          propertyId: p.id,
                          hideEmpty: false,
                          dateBucket: "month",
                        },
                      }),
                    )
                  }
                >
                  {p.name || propertyTypeLabel(t, p.type)}
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              className="margaya-db-text-button"
              onClick={() =>
                update((current) => {
                  const id = newDatabaseId();
                  const status = newProperty(
                    "select",
                    t("pages:database.defaults.status"),
                    positionAfterAll(current.properties),
                    id,
                  );
                  return updateView(
                    { ...current, properties: [...current.properties, status] },
                    view.id,
                    {
                      groupBy: {
                        propertyId: id,
                        hideEmpty: false,
                        dateBucket: "month",
                      },
                    },
                  );
                })
              }
            >
              <Plus className="size-3.5" aria-hidden />
              {t("pages:database.kanban.addStatus")}
            </button>
          ))}
      </div>
    );
  }

  const findGroup = (key: string) => groups.find((group) => group.key === key);

  const onDragStart = ({ active }: DragStartEvent) => {
    const { row } = parseId(String(active.id));
    const found = data.rows.find((r) => r.id === row);
    if (found) setDragging({ row: found });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    if (!over) return;
    const from = parseId(String(active.id));
    const to = parseId(String(over.id));
    const fromGroup = findGroup(from.group) ?? null;
    const toGroup = findGroup(to.group);
    const rowId = from.row;
    if (!rowId || !toGroup) return;
    if (to.row === rowId) return;
    update((current) => {
      let next = current;
      const row = current.rows.find((r) => r.id === rowId);
      if (!row) return current;
      if (fromGroup?.key !== toGroup.key) {
        next = setCell(
          next,
          rowId,
          property.id,
          valueForGroupMove(
            property,
            rowValue(row, property),
            fromGroup,
            toGroup,
          ),
        );
      }
      if (view.sorts.length > 0) return next;
      if (to.row) {
        const sameGroup = fromGroup?.key === toGroup.key;
        const fromIndex = sameGroup
          ? toGroup.rows.findIndex((r) => r.id === rowId)
          : -1;
        const toIndex = toGroup.rows.findIndex((r) => r.id === to.row);
        return moveRow(
          next,
          rowId,
          sameGroup && fromIndex < toIndex
            ? { afterId: to.row }
            : { beforeId: to.row },
        );
      }
      const last = toGroup.rows.filter((r) => r.id !== rowId).at(-1);
      return last ? moveRow(next, rowId, { afterId: last.id }) : next;
    });
  };

  const onAdd = (group: RowGroup) => {
    if (!hasRowRoom()) return;
    const id = newDatabaseId();
    const last = group.rows.at(-1);
    update((current) =>
      addRow(current, {
        id,
        createdBy: userId,
        cells: {
          [property.id]: valueForGroupMove(property, null, null, group),
        },
        ...(last ? { afterId: last.id } : {}),
      }),
    );
    editRowTitle(id);
  };

  return (
    <DndContext
      accessibility={DND_ACCESSIBILITY}
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragCancel={() => setDragging(null)}
      onDragEnd={onDragEnd}
    >
      <div className="margaya-db-board">
        {groups.map((group) => (
          <Column
            key={group.key}
            group={group}
            property={property}
            view={view}
            fields={fields}
            onAdd={onAdd}
          />
        ))}
        {groups.length === 0 && (
          <p className="margaya-db-empty">{t("pages:database.empty")}</p>
        )}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging ? (
          <div className="margaya-db-card is-overlay">
            <span className="margaya-db-card-button">
              <CardContent row={dragging.row} fields={fields} />
            </span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
