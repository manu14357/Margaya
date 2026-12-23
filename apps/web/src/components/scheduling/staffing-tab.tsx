import {
  type Announcements,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  useDraggable,
} from "@dnd-kit/core";
import { Copy } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  placeCoordinates,
  placeUnder,
  useBoardSensors,
} from "@/components/common/board-column";
import { PageActions } from "@/components/common/page-actions";
import {
  errorText,
  HeaderAction,
  ListToolbar,
  LoadError,
  RowsSkeleton,
  ToolbarSearch,
  useFormatMinutes,
} from "@/components/maintenance/maintenance-common";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type {
  Assignment,
  StaffingPerson,
  StaffingWarning,
} from "@/fetchers/scheduling/schedule";
import { useStaffingMutations } from "@/hooks/mutations/scheduling/use-schedule-mutations";
import { useStaffing } from "@/hooks/queries/scheduling/use-schedule";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import type { ModuleTabProps } from "@/lib/module-search";
import { readPreflight } from "@/lib/posting/preflight";
import { plannedMinutes, readCell } from "@/lib/schedule/staffing";
import { addDays, dayOf, isDay, startOfWeek } from "@/lib/schedule/zoned";
import { toast } from "@/lib/toast";
import { useUserPreferencesStore } from "@/store/user-preferences";
import {
  NoWorkCenters,
  PeriodNav,
  SiteFilter,
  useMinute,
  usePlanZone,
  useSearchText,
} from "./schedule-ui";
import { useScheduleFormat, useStaffingWarningLabels } from "./schedule-words";
import { StaffingDialog } from "./staffing-dialog";
import {
  assignmentDrag,
  Chip,
  personDrag,
  StaffingGrid,
} from "./staffing-grid";

const DAYS = 7;

function StripPerson({
  person,
  about,
}: {
  person: StaffingPerson;
  about: string;
}) {
  const drag = useDraggable({ id: personDrag(person.id) });
  return (
    <Chip
      ref={drag.setNodeRef}
      person={person}
      about={about}
      className={cn(
        "w-44 shrink-0 cursor-grab touch-manipulation outline-none focus-visible:ring-2 focus-visible:ring-ring",
        drag.isDragging && "opacity-40",
      )}
      {...drag.attributes}
      {...drag.listeners}
      aria-roledescription={undefined}
    />
  );
}

/** Who works where on each day of a week. */
export function StaffingTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const minutes = useFormatMinutes();
  const now = useMinute();
  const [zone, takeZone] = usePlanZone();
  const format = useScheduleFormat(zone);
  const weekStartsOn = useUserPreferencesStore((state) => state.weekStartsOn);
  const phone = useMediaQuery("(max-width: 639px)");
  const { canUpdateSchedule } = useWorkspacePermission();
  const { create, update, remove, copy } = useStaffingMutations(workspaceId);
  const sensors = useBoardSensors(placeCoordinates, ["Space"]);
  const preflight = usePreflight();
  const warnings = useStaffingWarningLabels();
  const [dragging, setDragging] = useState<StaffingPerson | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosenDay, setChosenDay] = useState<string | null>(null);
  const onQ = useCallback(
    (q: string) => onSearchChange({ q }),
    [onSearchChange],
  );
  const [text, setText] = useSearchText(search.q, onQ);

  const today = dayOf(now, zone);
  const first = startOfWeek(
    isDay(search.from) ? search.from : today,
    weekStartsOn,
  );
  const last = addDays(first, DAYS - 1);
  const staffing = useStaffing(workspaceId, {
    ...(search.siteId ? { siteId: search.siteId } : {}),
    from: first,
    to: last,
  });
  const board = staffing.data;
  const zoneOfAnswer = board?.timeZone;
  useEffect(() => takeZone(zoneOfAnswer), [takeZone, zoneOfAnswer]);

  const days = board?.days.map(({ day }) => day) ?? [];
  // A phone shows one day at a time: the one chosen, today, or the first.
  const day =
    [chosenDay, today].find((one) => one && days.includes(one)) ?? days[0];
  const shownDays = phone && day ? [day] : days;
  const totals = useMemo(
    () => (board ? plannedMinutes(board) : new Map<string, number>()),
    [board],
  );
  const wanted = (search.q ?? "").trim().toLowerCase();
  const found = useCallback(
    (person: StaffingPerson) =>
      !wanted ||
      person.name.toLowerCase().includes(wanted) ||
      Boolean(person.departmentName?.toLowerCase().includes(wanted)),
    [wanted],
  );
  const mayEdit = canUpdateSchedule();

  const failed = (error: unknown) =>
    toast.error(errorText(error, t("scheduling:staffing.failed")));
  /** What speaks against it is asked first; then it goes through anyway. */
  const send = (
    save: (acknowledgedWarnings: string[]) => Promise<unknown>,
    onError: (error: unknown) => void = failed,
    onDone?: () => void,
  ) =>
    void preflight.run(async (acknowledged) => {
      try {
        await save(acknowledged);
        onDone?.();
      } catch (error) {
        if (readPreflight(error)) throw error;
        onError(error);
      }
    });
  const add = (person: StaffingPerson, workCenterId: string, on: string) =>
    send((acknowledgedWarnings) =>
      create.mutateAsync({
        userId: person.id,
        workCenterId,
        day: on,
        ...(board?.shifts.some(({ id }) => id === person.shiftId) && {
          shiftId: person.shiftId,
        }),
        acknowledgedWarnings,
      }),
    );
  const personOf = (id: string) =>
    board?.people.find((person) => person.id === id);
  const dragged = (id: string | number) => {
    const assignment = board?.assignments.find(
      (one) => assignmentDrag(one.id) === id,
    );
    const person = assignment
      ? personOf(assignment.userId)
      : board?.people.find((one) => personDrag(one.id) === id);
    return { assignment, person };
  };
  const drop = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const cell = over && readCell(String(over.id));
    const { assignment, person } = dragged(active.id);
    if (!cell || !person) return;
    if (!assignment) {
      add(person, cell.workCenterId, cell.day);
    } else if (
      assignment.day !== cell.day ||
      assignment.workCenterId !== cell.workCenterId
    ) {
      send((acknowledgedWarnings) =>
        update.mutateAsync({
          id: assignment.id,
          ...cell,
          acknowledgedWarnings,
        }),
      );
    }
  };
  const copyWeek = () =>
    copy.mutate(
      {
        from: addDays(first, -DAYS),
        to: first,
        days: DAYS,
        ...(search.siteId && { siteId: search.siteId }),
      },
      {
        onSuccess: ({ created, skipped }) =>
          toast.success(
            [
              created > 0
                ? t("scheduling:staffing.copied", { count: created })
                : t("scheduling:staffing.copiedNone"),
              skipped > 0 &&
                t("scheduling:staffing.skipped", { count: skipped }),
            ]
              .filter(Boolean)
              .join(" "),
          ),
        onError: failed,
      },
    );

  const nameOf = (id: string | number) => dragged(id).person?.name ?? "";
  const said = (
    key: "over" | "dropped",
    active: string | number,
    over: string | number | undefined,
  ) => {
    const name = nameOf(active);
    const cell = over === undefined ? null : readCell(String(over));
    if (!cell) return t("scheduling:staffing.said.nowhere", { name });
    const values = {
      name,
      workCenter:
        board?.workCenters.find(({ id }) => id === cell.workCenterId)?.name ??
        "",
      day: format.weekday(cell.day),
    };
    return key === "over"
      ? t("scheduling:staffing.said.over", values)
      : t("scheduling:staffing.said.dropped", values);
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      t("scheduling:staffing.said.picked", { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) => said("over", active.id, over?.id),
    onDragEnd: ({ active, over }) => said("dropped", active.id, over?.id),
    onDragCancel: ({ active }) =>
      t("scheduling:staffing.said.cancelled", { name: nameOf(active.id) }),
  };

  const openOne = (assignment: Assignment) => {
    setProblem(null);
    setOpenId(assignment.id);
  };
  const opened = board?.assignments.find(({ id }) => id === openId);
  const strip = (board?.people ?? [])
    .filter(found)
    .sort(
      (a, b) =>
        (totals.get(a.id) ?? 0) - (totals.get(b.id) ?? 0) ||
        a.name.localeCompare(b.name),
    );

  let body: React.ReactNode;
  if (staffing.isError && !board) {
    body = <LoadError onRetry={() => void staffing.refetch()} />;
  } else if (!board) {
    body = <RowsSkeleton />;
  } else if (board.workCenters.length === 0) {
    body = <NoWorkCenters workspaceId={workspaceId} />;
  } else {
    body = (
      <DndContext
        accessibility={{
          announcements,
          container: document.body,
          screenReaderInstructions: {
            draggable: t("scheduling:staffing.said.help"),
          },
        }}
        sensors={sensors}
        collisionDetection={placeUnder}
        onDragStart={({ active }) =>
          setDragging(dragged(active.id).person ?? null)
        }
        onDragCancel={() => setDragging(null)}
        onDragEnd={drop}
      >
        {phone ? (
          <div className="shrink-0 overflow-x-auto border-border/80 border-b px-3 py-2">
            <ToggleGroup
              size="sm"
              variant="outline"
              aria-label={t("scheduling:staffing.day")}
              value={day ? [day] : []}
              onValueChange={([next]) => {
                if (next) setChosenDay(next);
              }}
            >
              {days.map((one) => (
                <Toggle key={one} value={one} className="px-2 text-xs">
                  {format.weekdayName(one)} {format.dayNumber(one)}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>
        ) : (
          mayEdit && (
            <section
              aria-label={t("scheduling:staffing.people")}
              title={t("scheduling:staffing.drag")}
              className="flex shrink-0 gap-2 overflow-x-auto border-border/80 border-b bg-muted/40 px-3 py-2 sm:px-4"
            >
              {strip.map((person) => {
                const planned = totals.get(person.id) ?? 0;
                return (
                  <StripPerson
                    key={person.id}
                    person={person}
                    about={
                      planned > 0
                        ? t("scheduling:staffing.week", {
                            time: minutes(planned),
                          })
                        : t("scheduling:staffing.free")
                    }
                  />
                );
              })}
              {strip.length === 0 && (
                <p className="py-1 text-muted-foreground text-sm">
                  {t("scheduling:staffing.noPeople")}
                </p>
              )}
            </section>
          )
        )}
        <div
          className="flex min-h-80 flex-1 flex-col transition-opacity data-loading:opacity-60"
          data-loading={staffing.isPlaceholderData || undefined}
        >
          <StaffingGrid
            board={board}
            days={shownDays}
            today={today}
            format={format}
            found={found}
            edit={mayEdit ? { onAdd: add, onOpen: openOne } : undefined}
          />
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging && (
            <Chip
              person={dragging}
              className="w-40 cursor-grabbing shadow-lg"
            />
          )}
        </DragOverlay>
      </DndContext>
    );
  }

  return (
    <>
      <PageActions>
        {mayEdit && (board?.workCenters.length ?? 0) > 0 && (
          <HeaderAction
            icon={Copy}
            label={t("scheduling:staffing.copy")}
            variant="outline"
            tip="page.primary"
            loading={copy.isPending}
            onClick={copyWeek}
          />
        )}
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("scheduling:staffing.search")}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
        <PeriodNav
          label={`${format.day(first)} – ${format.day(last)}`}
          onPrevious={() => onSearchChange({ from: addDays(first, -DAYS) })}
          onToday={() => {
            setChosenDay(null);
            onSearchChange({ from: "" });
          }}
          onNext={() => onSearchChange({ from: addDays(first, DAYS) })}
        />
      </ListToolbar>
      {body}
      <PreflightDialog
        {...preflight.dialogProps}
        describe={({ code }) =>
          code in warnings ? warnings[code as StaffingWarning] : undefined
        }
      />
      {board && opened && (
        <StaffingDialog
          key={opened.id}
          board={board}
          assignment={opened}
          name={personOf(opened.userId)?.name ?? ""}
          format={format}
          pending={update.isPending || remove.isPending}
          error={problem}
          onClose={() => setOpenId(null)}
          onSave={(change) =>
            send(
              (acknowledgedWarnings) =>
                update.mutateAsync({
                  id: opened.id,
                  ...change,
                  acknowledgedWarnings,
                }),
              (error) =>
                setProblem(errorText(error, t("scheduling:staffing.failed"))),
              () => setOpenId(null),
            )
          }
          onRemove={() =>
            remove.mutate(opened.id, {
              onSuccess: () => setOpenId(null),
              onError: failed,
            })
          }
        />
      )}
    </>
  );
}
