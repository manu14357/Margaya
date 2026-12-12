import {
  type Announcements,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  useDraggable,
  useDroppable,
} from "@dnd-kit/core";
import { Columns3, GripVertical, SearchX } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BOARD_LIST,
  BoardColumn,
  BoardColumns,
  placeCoordinates,
  placeUnder,
  useBoardSensors,
} from "@/components/common/board-column";
import {
  EmptyState,
  ListToolbar,
  LoadError,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { useOrderError } from "@/components/production/order-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { PlanOrder, SchedulePlan } from "@/fetchers/scheduling/schedule";
import { usePlanMutations } from "@/hooks/mutations/scheduling/use-schedule-mutations";
import { usePlan } from "@/hooks/queries/scheduling/use-schedule";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import type { ModuleTabProps } from "@/lib/module-search";
import {
  type DateColumn,
  dateColumns,
  droppedDate,
  EARLIER,
  LATER,
  NO_DATE,
} from "@/lib/schedule/date-board";
import { addDays, dayOf, isDay, startOfDay } from "@/lib/schedule/zoned";
import { toast } from "@/lib/toast";
import { BoardCard, BoardCardMenu } from "./board-card";
import { DueDateDialog } from "./due-date-dialog";
import {
  LateToggle,
  PeriodNav,
  SiteFilter,
  useMinute,
  usePlanZone,
  useSearchText,
} from "./schedule-ui";
import { type ScheduleFormat, useScheduleFormat } from "./schedule-words";

const DAYS = 7;

type Column = DateColumn<PlanOrder>;
type Board = {
  workspaceId: string;
  format: ScheduleFormat;
  /** Left out for people who may not change orders. */
  onSetDue?: (order: PlanOrder, date: string | null) => void;
  onAskDue: (order: PlanOrder) => void;
};

/** Whether any work center is open on a day. */
function openOn(plan: SchedulePlan | undefined, timeZone: string) {
  const windows = (plan?.workCenters ?? []).flatMap((center) =>
    center.windows.map(({ start, end }) => ({
      start: Date.parse(start),
      end: Date.parse(end),
    })),
  );
  return (day: string) => {
    if (windows.length === 0) return true;
    const start = startOfDay(day, timeZone);
    const end = startOfDay(addDays(day, 1), timeZone);
    return windows.some((window) => window.start < end && window.end > start);
  };
}

const matches = (order: PlanOrder, text: string) =>
  [order.number, order.item.name, order.item.number, order.customerName].some(
    (value) => value?.toLowerCase().includes(text),
  );

function DraggableCard({
  board,
  order,
  showDue,
}: {
  board: Board;
  order: PlanOrder;
  showDue: boolean;
}) {
  const { t } = useTranslation();
  const { onSetDue } = board;
  const drag = useDraggable({ id: order.id, disabled: !onSetDue });
  return (
    <BoardCard
      ref={drag.setNodeRef}
      workspaceId={board.workspaceId}
      order={order}
      format={board.format}
      showDue={showDue}
      className={cn(
        onSetDue && "cursor-grab touch-manipulation",
        drag.isDragging && "opacity-40",
      )}
      // The whole card drags by mouse or touch; keys work on the grip alone.
      {...drag.listeners}
      tools={
        <>
          {onSetDue && (
            <Button
              ref={drag.setActivatorNodeRef}
              variant="ghost"
              size="icon-sm"
              className="cursor-grab text-muted-foreground max-sm:hidden"
              {...drag.attributes}
              aria-roledescription={undefined}
              aria-label={t("scheduling:board.drag", { number: order.number })}
            >
              <GripVertical aria-hidden />
            </Button>
          )}
          <BoardCardMenu
            workspaceId={board.workspaceId}
            order={order}
            onSetDue={onSetDue && (() => board.onAskDue(order))}
            onClearDue={onSetDue && (() => onSetDue(order, null))}
          />
        </>
      }
    />
  );
}

function DayColumn({
  board,
  column,
  name,
  today,
  closed,
}: {
  board: Board;
  column: Column;
  name: string;
  today: boolean;
  closed: boolean;
}) {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({
    id: column.id,
    disabled: !board.onSetDue || column.sets === undefined,
  });
  return (
    <BoardColumn
      name={name}
      count={column.orders.length}
      badge={
        today ? (
          <Badge variant="success">{t("scheduling:board.today")}</Badge>
        ) : closed ? (
          <Badge variant="outline">{t("scheduling:board.closed")}</Badge>
        ) : undefined
      }
      className="md:w-[248px] lg:w-[256px]"
      data-day={column.id}
    >
      <ul ref={setNodeRef} className={cn(BOARD_LIST, isOver && "bg-accent/50")}>
        {column.orders.map((order) => (
          <li key={order.id} className="min-w-0">
            <DraggableCard
              board={board}
              order={order}
              showDue={column.id === EARLIER || column.id === LATER}
            />
          </li>
        ))}
        {column.orders.length === 0 && (
          <li className="px-2 py-6 text-center text-muted-foreground text-sm">
            {t("scheduling:board.emptyColumn")}
          </li>
        )}
      </ul>
    </BoardColumn>
  );
}

/** Open work orders in the column of the day they are due. */
export function BoardTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const explain = useOrderError();
  const now = useMinute();
  const [zone, takeZone] = usePlanZone();
  const format = useScheduleFormat(zone);
  const { canUpdateSchedule, canUpdateWorkOrders } = useWorkspacePermission();
  const { dueDate, deadline } = usePlanMutations(workspaceId);
  const sensors = useBoardSensors(placeCoordinates);
  const [dragging, setDragging] = useState<PlanOrder | null>(null);
  const [asking, setAsking] = useState<{
    order: PlanOrder;
    date: string;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const onQ = useCallback(
    (q: string) => onSearchChange({ q }),
    [onSearchChange],
  );
  const [text, setText] = useSearchText(search.q, onQ);

  const today = dayOf(now, zone);
  const first = isDay(search.from) ? search.from : today;
  const last = addDays(first, DAYS - 1);
  const plan = usePlan(workspaceId, {
    ...(search.siteId ? { siteId: search.siteId } : {}),
    from: `${addDays(first, -1)}T00:00:00.000Z`,
    to: `${addDays(last, 2)}T00:00:00.000Z`,
  });
  const zoneOfPlan = plan.data?.timeZone;
  useEffect(() => takeZone(zoneOfPlan), [takeZone, zoneOfPlan]);

  const all = plan.data?.orders ?? [];
  const lateOnly = search.status === "late";
  const wanted = (search.q ?? "").trim().toLowerCase();
  const filtered = Boolean(wanted || lateOnly || search.siteId);
  const isOpen = useMemo(() => openOn(plan.data, zone), [plan.data, zone]);
  const columns = useMemo(
    () =>
      dateColumns(
        (plan.data?.orders ?? []).filter(
          (order) =>
            (!lateOnly || order.late) && (!wanted || matches(order, wanted)),
        ),
        first,
        isOpen,
      ),
    [plan.data, lateOnly, wanted, first, isOpen],
  );
  const shown = columns.reduce((sum, { orders }) => sum + orders.length, 0);
  const orderOf = (id: string) => all.find((order) => order.id === id);
  const nameOf = (column: string) =>
    column === EARLIER
      ? t("scheduling:board.earlier", { date: format.day(first) })
      : column === LATER
        ? t("scheduling:board.later", { date: format.day(last) })
        : column === NO_DATE
          ? t("scheduling:board.noDate")
          : format.weekday(column);

  const setDue = (order: PlanOrder, date: string | null) =>
    dueDate.mutate(
      { orderId: order.id, dueDate: date },
      {
        onSuccess: () =>
          toast.success(
            date
              ? t("scheduling:board.moved", {
                  number: order.number,
                  date: format.day(date),
                })
              : t("scheduling:board.cleared", { number: order.number }),
          ),
        onError: (error) => toast.error(explain(error)),
      },
    );
  const drop = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const order = orderOf(String(active.id));
    if (!order || !over) return;
    const date = droppedDate(columns, order.id, String(over.id));
    if (date === undefined) return;
    // A date the plan would ignore: say how firm it is in the same step.
    if (date && order.deadline === "none" && canUpdateSchedule()) {
      setProblem(null);
      setAsking({ order, date });
      return;
    }
    setDue(order, date);
  };
  const save = async (date: string, firmness: PlanOrder["deadline"]) => {
    if (!asking) return;
    const { order } = asking;
    setProblem(null);
    try {
      if (date !== order.dueDate) {
        await dueDate.mutateAsync({ orderId: order.id, dueDate: date });
      }
      if (firmness !== order.deadline) {
        await deadline.mutateAsync({ orderId: order.id, deadline: firmness });
      }
      setAsking(null);
      toast.success(
        t("scheduling:board.moved", {
          number: order.number,
          date: format.day(date),
        }),
      );
    } catch (error) {
      setProblem(explain(error));
    }
  };

  const board: Board = {
    workspaceId,
    format,
    onSetDue: canUpdateWorkOrders() ? setDue : undefined,
    onAskDue: (order) => {
      setProblem(null);
      setAsking({ order, date: order.dueDate ?? today });
    },
  };
  const numberOf = (id: string | number) => orderOf(String(id))?.number ?? "";
  const said = (
    key: "over" | "dropped",
    active: string | number,
    over: string | number | undefined,
  ) => {
    const number = numberOf(active);
    if (over === undefined) {
      return t("scheduling:board.said.nowhere", { number });
    }
    const values = { number, column: nameOf(String(over)) };
    return key === "over"
      ? t("scheduling:board.said.over", values)
      : t("scheduling:board.said.dropped", values);
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      t("scheduling:board.said.picked", { number: numberOf(active.id) }),
    onDragOver: ({ active, over }) => said("over", active.id, over?.id),
    onDragEnd: ({ active, over }) => said("dropped", active.id, over?.id),
    onDragCancel: ({ active }) =>
      t("scheduling:board.said.cancelled", { number: numberOf(active.id) }),
  };
  const clear = () => {
    setText("");
    onSearchChange({ q: "", status: "", siteId: "" });
  };

  let body: React.ReactNode;
  if (plan.isError && !plan.data) {
    body = <LoadError onRetry={() => void plan.refetch()} />;
  } else if (!plan.data) {
    body = <RowsSkeleton />;
  } else if (shown === 0) {
    body = (
      <EmptyState
        icon={filtered ? <SearchX aria-hidden /> : <Columns3 aria-hidden />}
        title={
          filtered
            ? t("scheduling:board.noMatch.title")
            : t("scheduling:board.empty.title")
        }
        description={
          filtered
            ? t("scheduling:board.noMatch.description")
            : t("scheduling:board.empty.description")
        }
        action={
          filtered && (
            <Button variant="outline" size="sm" onClick={clear}>
              {t("scheduling:parts.clear")}
            </Button>
          )
        }
      />
    );
  } else {
    body = (
      <DndContext
        accessibility={{
          announcements,
          container: document.body,
          screenReaderInstructions: {
            draggable: t("scheduling:board.said.help"),
          },
        }}
        sensors={sensors}
        collisionDetection={placeUnder}
        onDragStart={({ active }) =>
          setDragging(orderOf(String(active.id)) ?? null)
        }
        onDragCancel={() => setDragging(null)}
        onDragEnd={drop}
      >
        <BoardColumns
          label={t("scheduling:board.label")}
          data-slot="schedule-board"
        >
          {columns.map((column) => (
            <DayColumn
              key={column.id}
              board={board}
              column={column}
              name={nameOf(column.id)}
              today={column.id === today}
              closed={isDay(column.id) && !isOpen(column.id)}
            />
          ))}
        </BoardColumns>
        <DragOverlay dropAnimation={null}>
          {dragging && (
            <BoardCard
              workspaceId={workspaceId}
              order={dragging}
              format={format}
              className="cursor-grabbing shadow-lg"
            />
          )}
        </DragOverlay>
      </DndContext>
    );
  }

  return (
    <>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("scheduling:board.search")}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
        <PeriodNav
          label={`${format.day(first)} – ${format.day(last)}`}
          onPrevious={() => onSearchChange({ from: addDays(first, -DAYS) })}
          onToday={() => onSearchChange({ from: "" })}
          onNext={() => onSearchChange({ from: addDays(first, DAYS) })}
        />
        <div className="ms-auto">
          <LateToggle
            count={all.filter(({ late }) => late).length}
            pressed={lateOnly}
            onChange={(only) => onSearchChange({ status: only ? "late" : "" })}
          />
        </div>
      </ListToolbar>
      {body}
      {asking && (
        <DueDateDialog
          key={asking.order.id}
          order={asking.order}
          date={asking.date}
          mayPlan={canUpdateSchedule()}
          pending={dueDate.isPending || deadline.isPending}
          error={problem}
          onClose={() => setAsking(null)}
          onSave={(date, firmness) => void save(date, firmness)}
        />
      )}
    </>
  );
}
