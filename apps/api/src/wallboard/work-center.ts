import { and, eq, inArray, notInArray } from "drizzle-orm";
import db from "../database";
import { projectTable, workCenterTable } from "../database/schema";
import { isProductionAppOn } from "../production/platform";
import { floorQueue, floorWorkCenters } from "../production-floor/cards";
import { memberIdsWith } from "../utils/member-ids-with";
import type { WallboardSlide } from "./types";

// The slide of one work center: what runs there now and what comes next, for
// orders of the wallboard's project. Read with the owner's rights, like
// every slide; no id of an order or a person leaves here.

const MAX_RUNNING = 6;
const MAX_NEXT = 8;

export type Reader = {
  workspaceId: string;
  projectId: string;
  ownerId: string;
};

/** The work centers these slides may show, by id. */
export async function slideWorkCenters(
  slides: readonly WallboardSlide[],
  { workspaceId, ownerId }: Pick<Reader, "workspaceId" | "ownerId">,
): Promise<Map<string, string>> {
  const ids = slides.flatMap((slide) => slide.workCenterId ?? []);
  if (ids.length === 0) return new Map();
  const [on, readers] = await Promise.all([
    isProductionAppOn(workspaceId),
    memberIdsWith(workspaceId, { work_order: ["read"] }),
  ]);
  if (!on || !readers.includes(ownerId)) return new Map();
  const rows = await db
    .select({ id: workCenterTable.id, name: workCenterTable.name })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        inArray(workCenterTable.id, ids),
      ),
    );
  return new Map(rows.map((row) => [row.id, row.name]));
}

type Card = Awaited<ReturnType<typeof floorQueue>>["cards"][number];

/** The owner's floor with every other project left out. */
export async function readerOfProject({
  workspaceId,
  projectId,
  ownerId,
}: Reader) {
  const others = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        notInArray(projectTable.id, [projectId]),
      ),
    );
  return {
    workspaceId,
    userId: ownerId,
    hiddenProjectIds: others.map(({ id }) => id),
  };
}

/** What a wall shows of an operation. */
export const shownCard = (card: Card) => ({
  order: card.order.number,
  operation: card.name,
  item: card.item.number,
  itemName: card.item.name,
  unit: card.item.unit,
  good: card.goodQuantity,
  target: card.targetQuantity,
  dueDate: card.order.dueDate,
  late: card.order.late,
  priority: card.order.priority,
});

export async function workCenterQueue(reader: Reader, workCenterId: string) {
  const floor = await readerOfProject(reader);
  const [{ cards }, { workCenters }] = await Promise.all([
    floorQueue(floor, { workCenterId }),
    floorWorkCenters(floor),
  ]);
  const center = workCenters.find(({ id }) => id === workCenterId);
  const running = cards.filter((card) => card.status === "in_progress");
  const next = cards.filter((card) => card.status !== "in_progress");
  return {
    down: center?.down ?? false,
    maintained: center?.maintained ?? false,
    machine: center?.machine ?? null,
    running: running.slice(0, MAX_RUNNING).map((card) => ({
      ...shownCard(card),
      since:
        card.running.length > 0
          ? new Date(
              Math.min(...card.running.map((run) => run.startedAt.getTime())),
            )
          : null,
      people: card.running.flatMap((run) => run.user?.name ?? []),
    })),
    next: next.slice(0, MAX_NEXT).map((card) => ({
      ...shownCard(card),
      ready: card.status !== "waiting",
    })),
    waitingCount: next.length,
  };
}
