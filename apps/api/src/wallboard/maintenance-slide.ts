import { maintenanceScoreboard } from "../maintenance/kpis";
import { memberIdsWith } from "../utils/member-ids-with";
import { projectsCappedForUser } from "../utils/require-workspace-permission";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import type { WallboardSlide } from "./types";
import { type Reader, readerOfProject } from "./work-center";

// The maintenance scoreboard on a wall: each work center's down state and
// preventive backlog, counting maintenance orders of the wallboard's project
// only. Read with the owner's rights, like every slide; no id of an order or
// a person, and no name of who did the work, leaves here.

const MAX_CENTERS = 12;

const READ = { maintenance: ["read"] };

/**
 * Whether the owner may put the maintenance scoreboard on a wall: their
 * workspace role, and their role in the wallboard's project when it caps it.
 */
export async function canShowMaintenance(
  slides: readonly WallboardSlide[],
  { workspaceId, projectId, ownerId }: Reader,
): Promise<boolean> {
  if (!slides.some(({ source }) => source === "maintenance")) return false;
  const [on, readers, capped] = await Promise.all([
    isWorkspaceAppEnabled(workspaceId, "maintenance"),
    memberIdsWith(workspaceId, READ),
    projectsCappedForUser(ownerId, workspaceId, [READ]),
  ]);
  return on && readers.includes(ownerId) && !capped.includes(projectId);
}

export async function maintenanceSlide(reader: Reader) {
  const { hiddenProjectIds } = await readerOfProject(reader);
  const { items } = await maintenanceScoreboard(
    reader.workspaceId,
    {},
    hiddenProjectIds,
  );
  // What needs someone first: down or overdue, then the rest by name.
  const shown = [
    ...items.filter(({ state }) => state === "alert"),
    ...items.filter(({ state }) => state !== "alert"),
  ];
  return {
    total: shown.length,
    scoreboard: {
      hiddenCount: Math.max(0, shown.length - MAX_CENTERS),
      workCenters: shown.slice(0, MAX_CENTERS).map((row) => ({
        name: row.workCenter.name,
        // Down or not; since when stays in the app.
        down: row.down,
        overdue: row.overdue,
        dueToday: row.dueToday,
        dueSoon: row.dueSoon,
        unplanned: row.unplanned,
        lastCompletedAt: row.lastCompleted?.at ?? null,
        state: row.state,
      })),
    },
  };
}
