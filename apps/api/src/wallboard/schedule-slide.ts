import { floorSchedule } from "../schedule/floor";
import { isScheduleAppOn } from "../schedule/platform";
import { memberIdsWith } from "../utils/member-ids-with";
import type { WallboardSlide } from "./types";
import { type Reader, readerOfProject, shownCard } from "./work-center";

// The schedule slide: what runs at each work center and when the plan starts
// what comes next, for orders of the wallboard's project. Read with the
// owner's rights, like every slide; no id of an order or a person leaves here.

const MAX_CENTERS = 9;
const MAX_RUNNING = 2;
const MAX_NEXT = 4;

/** Whether the owner may put the schedule on a wall. */
export async function canShowSchedule(
  slides: readonly WallboardSlide[],
  { workspaceId, ownerId }: Pick<Reader, "workspaceId" | "ownerId">,
): Promise<boolean> {
  if (!slides.some(({ source }) => source === "schedule")) return false;
  const [on, readers] = await Promise.all([
    isScheduleAppOn(workspaceId),
    memberIdsWith(workspaceId, { schedule: ["read"], work_order: ["read"] }),
  ]);
  return on && readers.includes(ownerId);
}

export async function scheduleSlide(reader: Reader) {
  const { plannedAt, workCenters } = await floorSchedule(
    await readerOfProject(reader),
  );
  // Work centers with nothing planned come last, shown as idle.
  const isIdle = ({ running, waitingCount, down }: (typeof workCenters)[0]) =>
    running.length === 0 && waitingCount === 0 && !down;
  const shown = [
    ...workCenters.filter((center) => !isIdle(center)),
    ...workCenters.filter(isIdle),
  ];
  return {
    total: shown.reduce(
      (sum, { running, waitingCount }) => sum + running.length + waitingCount,
      0,
    ),
    schedule: {
      plannedAt,
      hiddenCount: Math.max(0, shown.length - MAX_CENTERS),
      workCenters: shown.slice(0, MAX_CENTERS).map((center) => ({
        name: center.name,
        timeZone: center.timeZone,
        down: center.down,
        maintained: center.maintained,
        idle: isIdle(center),
        running: center.running.slice(0, MAX_RUNNING).map(shownCard),
        next: center.next.slice(0, MAX_NEXT).map((card) => ({
          ...shownCard(card),
          start: card.plannedStart,
          plannedLate: card.plannedLate,
        })),
        moreCount:
          Math.max(0, center.running.length - MAX_RUNNING) +
          Math.max(0, center.waitingCount - MAX_NEXT),
      })),
    },
  };
}
