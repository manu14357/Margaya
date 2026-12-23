import { eq } from "drizzle-orm";
import db from "../database";
import { gaugeTable, registerItemTable } from "../database/schema";
import { notifySystem } from "../notification/system";
import { memberIdsWith } from "../utils/member-ids-with";

// Inbox notices about a gauge, to the person who looks after it, else to who
// made it a gauge; only while that person may read gauges. Without them a
// failed gauge, or one that falls due while no calibration project is set,
// would pass unseen.

export const GAUGE_DUE_TYPE = "gauge_due";
export const GAUGE_FAILED_TYPE = "gauge_failed";

async function gaugeOf(registerItemId: string) {
  const [gauge] = await db
    .select({
      number: gaugeTable.number,
      name: registerItemTable.name,
      status: registerItemTable.status,
      ownerId: gaugeTable.ownerId,
      createdBy: gaugeTable.createdBy,
    })
    .from(gaugeTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, gaugeTable.registerItemId),
    )
    .where(eq(gaugeTable.registerItemId, registerItemId))
    .limit(1);
  return gauge ?? null;
}

/** Tells the gauge's owner; nobody when they did it themselves or it is retired. */
export async function notifyGaugeOwner(input: {
  type: typeof GAUGE_DUE_TYPE | typeof GAUGE_FAILED_TYPE;
  workspaceId: string;
  registerItemId: string;
  actorId?: string | null;
}) {
  const gauge = await gaugeOf(input.registerItemId);
  if (!gauge || gauge.status === "retired") return;
  // They may have left the workspace, or lost the right to see gauges.
  const readers = await memberIdsWith(input.workspaceId, { gauge: ["read"] });
  const userId = [gauge.ownerId, gauge.createdBy].find(
    (id) => id && readers.includes(id),
  );
  if (!userId || userId === input.actorId) return;
  const failed = input.type === GAUGE_FAILED_TYPE;
  await notifySystem({
    userId,
    type: input.type,
    // English fallbacks for email and digests; the web renders the type.
    title: failed
      ? `Calibration failed: ${gauge.number} ${gauge.name}`
      : `Calibration due: ${gauge.number} ${gauge.name}`,
    content: failed
      ? "Repair or replace the gauge, then record a new calibration."
      : "Record its calibration to keep using it.",
    eventData: {
      workspaceId: input.workspaceId,
      registerItemId: input.registerItemId,
      gaugeNumber: gauge.number,
      gaugeName: gauge.name,
    },
    resourceId: input.workspaceId,
    resourceType: "workspace",
    actorId: input.actorId ?? null,
  });
}
