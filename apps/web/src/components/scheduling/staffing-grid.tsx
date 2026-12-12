import { useDraggable, useDroppable } from "@dnd-kit/core";
import { TriangleAlert } from "lucide-react";
import type { HTMLAttributes, Ref } from "react";
import { useTranslation } from "react-i18next";
import { useFormatMinutes } from "@/components/maintenance/maintenance-common";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type {
  Assignment,
  StaffingBoard,
  StaffingPerson,
} from "@/fetchers/scheduling/schedule";
import { cn } from "@/lib/cn";
import { getInitials } from "@/lib/get-initials";
import { cellId } from "@/lib/schedule/staffing";
import { PersonPicker } from "./person-picker";
import {
  isWeekend,
  type ScheduleFormat,
  useStaffingWarningLabels,
} from "./schedule-words";

/** The ids of what is dragged: a person from the list, or a chip. */
export const personDrag = (userId: string) => `person:${userId}`;
export const assignmentDrag = (id: string) => `assignment:${id}`;

export function PersonFace({
  person,
}: {
  person: Pick<StaffingPerson, "name" | "image">;
}) {
  return (
    <Avatar className="size-5 shrink-0">
      {person.image && <AvatarImage src={person.image} alt="" />}
      <AvatarFallback className="text-[9px]">
        {getInitials(person.name)}
      </AvatarFallback>
    </Avatar>
  );
}

const CHIP =
  "flex w-full min-w-0 items-center gap-1.5 rounded-md border border-border/80 bg-card px-1.5 py-1 text-start text-xs shadow-xs/5";

/** Somebody at a work center: the name, how long, and what to check. */
export function Chip({
  person,
  about,
  warnings = [],
  className,
  ref,
  ...props
}: {
  person: Pick<StaffingPerson, "name" | "image">;
  about?: string;
  warnings?: readonly string[];
  ref?: Ref<HTMLElement>;
} & HTMLAttributes<HTMLElement>) {
  const { t } = useTranslation();
  const Tag = props.onClick ? "button" : "div";
  return (
    <Tag
      // Both elements take the same ref here.
      ref={ref as Ref<HTMLButtonElement & HTMLDivElement>}
      {...(props.onClick && { type: "button" as const })}
      className={cn(CHIP, className)}
      {...props}
    >
      <PersonFace person={person} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{person.name}</span>
        {about && (
          <span className="block truncate text-[11px] text-muted-foreground">
            {about}
          </span>
        )}
      </span>
      {warnings.length > 0 && (
        <span title={warnings.join("\n")} className="shrink-0">
          <TriangleAlert
            aria-hidden
            className="size-3.5 text-warning-foreground"
          />
          <span className="sr-only">
            {t("scheduling:staffing.warning", { count: warnings.length })}:{" "}
            {warnings.join(", ")}
          </span>
        </span>
      )}
    </Tag>
  );
}

function DraggableChip({
  assignment,
  onOpen,
  ...chip
}: {
  assignment: Assignment;
  onOpen: () => void;
  person: StaffingPerson;
  about?: string;
  warnings: string[];
  className?: string;
}) {
  const drag = useDraggable({ id: assignmentDrag(assignment.id) });
  return (
    <Chip
      ref={drag.setNodeRef}
      {...chip}
      {...drag.attributes}
      {...drag.listeners}
      aria-roledescription={undefined}
      onClick={onOpen}
      className={cn(
        "touch-manipulation outline-none hover:border-border focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
        chip.className,
        drag.isDragging && "opacity-40",
      )}
    />
  );
}

type GridProps = {
  board: StaffingBoard;
  days: readonly string[];
  today: string;
  format: ScheduleFormat;
  /** Names the search is after; the others step back. */
  found: (person: StaffingPerson) => boolean;
  /** All left out for people who may only look. */
  edit?: {
    onAdd: (person: StaffingPerson, workCenterId: string, day: string) => void;
    onOpen: (assignment: Assignment) => void;
  };
};

function Cell({
  grid,
  center,
  day,
}: {
  grid: GridProps;
  center: StaffingBoard["workCenters"][number];
  day: string;
}) {
  const { t } = useTranslation();
  const minutes = useFormatMinutes();
  const warnings = useStaffingWarningLabels();
  const { board, edit, format } = grid;
  const { setNodeRef, isOver } = useDroppable({
    id: cellId(center.id, day),
    disabled: !edit,
  });
  const hours = center.days.find((one) => one.day === day);
  const closed = !hours || hours.openMinutes === 0;
  const there = board.assignments.filter(
    (one) => one.workCenterId === center.id && one.day === day,
  );
  const shiftOf = (id: string | null) =>
    board.shifts.find((shift) => shift.id === id)?.name;
  return (
    <td
      ref={setNodeRef}
      className={cn(
        "h-px border-border/70 border-e border-b p-1.5 align-top",
        closed && "bg-muted-foreground/7",
        isOver && "bg-accent",
      )}
      data-cell={cellId(center.id, day)}
    >
      <div className="flex h-full min-h-16 flex-col gap-1">
        {there.length > 0 && (
          <ul className="space-y-1">
            {there.map((assignment) => {
              const person = board.people.find(
                ({ id }) => id === assignment.userId,
              );
              if (!person) return null;
              const chip = {
                person,
                about: [
                  shiftOf(assignment.shiftId),
                  assignment.hours !== null && minutes(assignment.hours * 60),
                  assignment.overtime && t("scheduling:staffing.overtime"),
                  assignment.note,
                ]
                  .filter(Boolean)
                  .join(" · "),
                warnings: assignment.warnings.map((one) => warnings[one]),
                className: grid.found(person) ? undefined : "opacity-30",
              };
              return (
                <li key={assignment.id}>
                  {edit ? (
                    <DraggableChip
                      {...chip}
                      assignment={assignment}
                      onOpen={() => edit.onOpen(assignment)}
                    />
                  ) : (
                    <Chip {...chip} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-auto flex min-h-6 items-center justify-between gap-1 text-[11px] text-muted-foreground">
          <span
            className="truncate"
            title={
              hours?.bookedMinutes
                ? t("scheduling:staffing.bookedHint")
                : undefined
            }
          >
            {hours?.bookedMinutes
              ? t("scheduling:staffing.booked", {
                  time: minutes(hours.bookedMinutes),
                })
              : closed
                ? t("scheduling:staffing.closed")
                : ""}
          </span>
          {edit && (
            <PersonPicker
              board={board}
              workCenterId={center.id}
              day={day}
              label={t("scheduling:staffing.add", {
                workCenter: center.name,
                day: format.weekday(day),
              })}
              onPick={(person) => edit.onAdd(person, center.id, day)}
            />
          )}
        </div>
      </div>
    </td>
  );
}

/** Work centers down, days across, and the people in between. */
export function StaffingGrid(grid: GridProps) {
  const { t } = useTranslation();
  const { board, days, today, format } = grid;
  return (
    <div
      className="min-h-0 flex-1 overflow-auto overscroll-x-contain"
      data-slot="staffing-grid"
    >
      <table
        className="w-full table-fixed border-separate border-spacing-0 text-sm"
        style={{ minWidth: days.length > 1 ? 160 + days.length * 120 : 0 }}
      >
        <caption className="sr-only">{t("scheduling:staffing.grid")}</caption>
        <colgroup>
          <col className={days.length > 1 ? "w-40 lg:w-52" : "w-32"} />
          {days.map((day) => (
            <col key={day} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th
              scope="col"
              className="sticky start-0 top-0 z-20 border-border border-e border-b bg-background px-3 py-2 text-start font-normal text-muted-foreground text-xs"
            >
              {t("scheduling:staffing.workCenter")}
            </th>
            {days.map((day) => (
              <th
                key={day}
                scope="col"
                className={cn(
                  "sticky top-0 z-10 border-border border-e border-b bg-background px-2 py-2 text-start font-medium text-xs",
                  isWeekend(day) && "bg-(color:--weekend-tint)",
                )}
              >
                {format.weekdayName(day)}{" "}
                <span
                  className={cn(
                    "tabular-nums",
                    day === today &&
                      "rounded-full bg-(color:--today) px-1.5 py-px font-semibold text-background",
                  )}
                >
                  {format.dayNumber(day)}
                </span>
                {board.days.find((one) => one.day === day)?.closed && (
                  <span className="ms-1.5 font-normal text-muted-foreground">
                    {t("scheduling:staffing.holiday")}
                  </span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {board.workCenters.map((center) => (
            <tr key={center.id}>
              <th
                scope="row"
                className="sticky start-0 z-10 border-border border-e border-b bg-background px-3 py-2 text-start align-top font-medium text-[13px] leading-[18px]"
              >
                <span className="line-clamp-3 break-words">{center.name}</span>
                {center.site && (
                  <span className="block truncate font-normal text-[11px] text-muted-foreground">
                    {center.site.name}
                  </span>
                )}
              </th>
              {days.map((day) => (
                <Cell key={day} grid={grid} center={center} day={day} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
