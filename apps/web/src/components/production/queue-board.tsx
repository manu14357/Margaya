import {
  type Announcements,
  closestCorners,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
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
import { GripVertical } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatMinutes } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type { FloorCard, FloorWorkCenter } from "@/fetchers/production/floor";
import { cn } from "@/lib/cn";
import type { QueuePlace } from "@/lib/production-floor";
import { type Plan, QueueCard, QueueCardMenu } from "./queue-card";

export type QueueColumn = {
  /** A work center's id, "none", or a status. */
  id: string;
  name: string;
  badge?: ReactNode;
  cards: FloorCard[];
};

const COLUMN = "column:";

/** Where a drop puts a card; null when it lands where it was. */
export function dropPlace(
  columns: readonly QueueColumn[],
  id: string,
  over: string,
): { column: string; place: QueuePlace } | null {
  const from = columns.find(({ cards }) => cards.some((c) => c.id === id));
  const to = over.startsWith(COLUMN)
    ? columns.find((column) => column.id === over.slice(COLUMN.length))
    : columns.find(({ cards }) => cards.some((c) => c.id === over));
  if (!from || !to || over === id) return null;
  if (over.startsWith(COLUMN)) {
    return to === from && to.cards.at(-1)?.id === id
      ? null
      : { column: to.id, place: "last" };
  }
  const at = (card: string) => to.cards.findIndex((one) => one.id === card);
  const down = to === from && at(id) < at(over);
  return { column: to.id, place: down ? { after: over } : { before: over } };
}

type BoardProps = {
  workspaceId: string;
  label: string;
  columns: readonly QueueColumn[];
  workCenters: readonly FloorWorkCenter[];
  /** Columns are the queues of work centers, not statuses. */
  queues: boolean;
  /** Left out for people who may not plan. */
  onPlan?: Plan;
};

function CardTools({
  board,
  column,
  card,
}: {
  board: BoardProps;
  column: QueueColumn;
  card: FloorCard;
}) {
  if (!board.onPlan) return null;
  const at = column.cards.indexOf(card);
  return (
    <QueueCardMenu
      workspaceId={board.workspaceId}
      card={card}
      workCenters={board.workCenters}
      neighbours={
        board.queues
          ? {
              above: column.cards[at - 1]?.id ?? null,
              below: column.cards[at + 1]?.id ?? null,
            }
          : undefined
      }
      onPlan={board.onPlan}
    />
  );
}

function SortableCard(props: {
  board: BoardProps;
  column: QueueColumn;
  card: FloorCard;
}) {
  const { t } = useTranslation();
  const { board, card } = props;
  const sortable = useSortable({ id: card.id });
  return (
    <QueueCard
      ref={sortable.setNodeRef}
      workspaceId={board.workspaceId}
      card={card}
      className={cn(
        "cursor-grab touch-manipulation",
        sortable.isDragging && "opacity-40",
      )}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      // The whole card drags by mouse or touch; keys work on the grip alone.
      {...sortable.listeners}
      tools={
        <>
          <Button
            ref={sortable.setActivatorNodeRef}
            variant="ghost"
            size="icon-sm"
            className="cursor-grab text-muted-foreground max-sm:hidden"
            {...sortable.attributes}
            aria-roledescription={undefined}
            aria-label={t("production:queue.drag", { name: card.name })}
          >
            <GripVertical aria-hidden />
          </Button>
          <CardTools {...props} />
        </>
      }
    />
  );
}

function ColumnCards({
  board,
  column,
}: {
  board: BoardProps;
  column: QueueColumn;
}) {
  const { t } = useTranslation();
  const drags = Boolean(board.onPlan) && board.queues;
  const { setNodeRef, isOver } = useDroppable({
    id: `${COLUMN}${column.id}`,
    disabled: !drags,
  });
  return (
    <ul
      ref={setNodeRef}
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-y-contain rounded-b-xl px-1.5 pb-2",
        isOver && "bg-accent/50",
      )}
    >
      <SortableContext
        items={column.cards.map(({ id }) => id)}
        strategy={verticalListSortingStrategy}
        disabled={!drags}
      >
        {column.cards.map((card) => (
          <li key={card.id} className="min-w-0">
            {drags ? (
              <SortableCard board={board} column={column} card={card} />
            ) : (
              <QueueCard
                workspaceId={board.workspaceId}
                card={card}
                place={!board.queues}
                tools={<CardTools board={board} column={column} card={card} />}
              />
            )}
          </li>
        ))}
      </SortableContext>
      {column.cards.length === 0 && (
        <li className="px-2 py-6 text-center text-muted-foreground text-sm">
          {t("production:queue.emptyColumn")}
        </li>
      )}
    </ul>
  );
}

function Column({ board, column }: { board: BoardProps; column: QueueColumn }) {
  const { t } = useTranslation();
  const minutes = useFormatMinutes();
  const planned = column.cards.reduce((sum, c) => sum + c.plannedMinutes, 0);
  return (
    <section
      aria-label={column.name}
      className="flex h-full min-h-0 w-[calc(100vw-2.5rem)] max-w-[296px] shrink-0 snap-start scroll-ms-2 flex-col rounded-xl bg-muted/50 md:w-[280px] lg:w-[296px] dark:bg-card/60"
      data-queue-column={column.id}
    >
      <header className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm">
        <h2 className="min-w-0 break-words font-medium">{column.name}</h2>
        <span className="text-muted-foreground tabular-nums">
          {column.cards.length}
        </span>
        {column.badge}
        {planned > 0 && (
          <span
            className="ms-auto text-muted-foreground text-xs tabular-nums"
            title={t("production:queue.planned")}
          >
            <span className="sr-only">{t("production:queue.planned")} </span>
            {minutes(planned)}
          </span>
        )}
      </header>
      <ColumnCards board={board} column={column} />
    </section>
  );
}

/**
 * Columns of operations. In queues, a card moves by mouse, touch, or the
 * grip's keys; its menu does the same without a drag.
 */
export function QueueBoard(board: BoardProps) {
  const { t } = useTranslation();
  const { columns, onPlan } = board;
  const [dragging, setDragging] = useState<FloorCard | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 10 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const cardOf = (id: string) =>
    columns.flatMap(({ cards }) => cards).find((card) => card.id === id);

  const place = (over: string) => {
    for (const column of columns) {
      if (over === `${COLUMN}${column.id}`) {
        return { column: column.name, position: column.cards.length };
      }
      const at = column.cards.findIndex((card) => card.id === over);
      if (at >= 0) return { column: column.name, position: at + 1 };
    }
    return null;
  };
  const say = (
    key: "over" | "dropped",
    active: string | number,
    over: string | number | undefined,
  ) => {
    const name = cardOf(String(active))?.name ?? "";
    const at = over === undefined ? null : place(String(over));
    if (!at) return t("production:queue.said.nowhere", { name });
    const values = { name, column: at.column, position: at.position };
    return key === "over"
      ? t("production:queue.said.over", values)
      : t("production:queue.said.dropped", values);
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      t("production:queue.said.picked", {
        name: cardOf(String(active.id))?.name ?? "",
      }),
    onDragOver: ({ active, over }) => say("over", active.id, over?.id),
    onDragEnd: ({ active, over }) => say("dropped", active.id, over?.id),
    onDragCancel: ({ active }) =>
      t("production:queue.said.cancelled", {
        name: cardOf(String(active.id))?.name ?? "",
      }),
  };

  const drop = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const card = cardOf(String(active.id));
    const to = over && dropPlace(columns, String(active.id), String(over.id));
    if (!card || !to || !onPlan) return;
    const here = card.workCenter?.id ?? "none";
    onPlan(card, {
      position: to.place,
      ...(to.column !== here && {
        workCenterId: to.column === "none" ? null : to.column,
      }),
    });
  };

  return (
    <DndContext
      accessibility={{
        announcements,
        container: document.body,
        screenReaderInstructions: {
          draggable: t("production:queue.said.help"),
        },
      }}
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={({ active }) =>
        setDragging(cardOf(String(active.id)) ?? null)
      }
      onDragCancel={() => setDragging(null)}
      onDragEnd={drop}
    >
      <section
        aria-label={board.label}
        className="min-h-80 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain md:snap-none"
        data-slot="queue-board"
      >
        <div className="flex h-full min-w-max gap-2 p-2 md:gap-3 md:p-3">
          {columns.map((column) => (
            <Column key={column.id} board={board} column={column} />
          ))}
        </div>
      </section>
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <QueueCard
            workspaceId={board.workspaceId}
            card={dragging}
            className="cursor-grabbing shadow-lg"
          />
        )}
      </DragOverlay>
    </DndContext>
  );
}
