import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable, qualitySettingsTable } from "../database/schema";
import { publishEvent } from "../events";
import { getWorkspaceTimezone } from "../utils/timezone";
import type { GaugeClock } from "./rules";
import type { GaugeGate } from "./types";

type Reader = Pick<typeof db, "select">;

export type QualitySettings = {
  gaugeGate: GaugeGate;
  dueSoonDays: number;
  calibrationProjectId: string | null;
  closeRequiresVerification: boolean;
  /** Inspection lots may switch to reduced sampling after a good run. */
  allowReducedInspection: boolean;
};

export const DEFAULT_QUALITY_SETTINGS: QualitySettings = {
  gaugeGate: "block",
  dueSoonDays: 14,
  calibrationProjectId: null,
  closeRequiresVerification: false,
  allowReducedInspection: false,
};

/** The workspace's Quality settings, or the defaults until someone saves them. */
export async function qualitySettings(
  workspaceId: string,
  reader: Reader = db,
): Promise<QualitySettings> {
  const [row] = await reader
    .select({
      gaugeGate: qualitySettingsTable.gaugeGate,
      dueSoonDays: qualitySettingsTable.dueSoonDays,
      calibrationProjectId: qualitySettingsTable.calibrationProjectId,
      closeRequiresVerification: qualitySettingsTable.closeRequiresVerification,
      allowReducedInspection: qualitySettingsTable.allowReducedInspection,
    })
    .from(qualitySettingsTable)
    .where(eq(qualitySettingsTable.workspaceId, workspaceId))
    .limit(1);
  return row ?? { ...DEFAULT_QUALITY_SETTINGS };
}

/** What a gauge's status is measured with: the window and the workspace's days. */
export async function gaugeClock(
  workspaceId: string,
  settings?: Pick<QualitySettings, "dueSoonDays">,
): Promise<GaugeClock> {
  const { dueSoonDays } = settings ?? (await qualitySettings(workspaceId));
  return { dueSoonDays, timezone: await getWorkspaceTimezone(workspaceId) };
}

/** Saves the fields given; the others keep their value. */
export async function updateQualitySettings(
  workspaceId: string,
  userId: string,
  input: Partial<QualitySettings>,
): Promise<QualitySettings> {
  if (input.calibrationProjectId) {
    const [project] = await db
      .select({
        workspaceId: projectTable.workspaceId,
        archivedAt: projectTable.archivedAt,
        deletedAt: projectTable.deletedAt,
      })
      .from(projectTable)
      .where(eq(projectTable.id, input.calibrationProjectId))
      .limit(1);
    if (!project || project.workspaceId !== workspaceId || project.deletedAt) {
      throw new HTTPException(404, { message: "Project not found" });
    }
    if (project.archivedAt) {
      throw new HTTPException(400, { message: "The project is archived" });
    }
  }
  const current = await qualitySettings(workspaceId);
  const next: QualitySettings = {
    gaugeGate: input.gaugeGate ?? current.gaugeGate,
    dueSoonDays: input.dueSoonDays ?? current.dueSoonDays,
    calibrationProjectId:
      input.calibrationProjectId === undefined
        ? current.calibrationProjectId
        : input.calibrationProjectId,
    closeRequiresVerification:
      input.closeRequiresVerification ?? current.closeRequiresVerification,
    allowReducedInspection:
      input.allowReducedInspection ?? current.allowReducedInspection,
  };
  await db
    .insert(qualitySettingsTable)
    .values({ workspaceId, ...next, updatedBy: userId })
    .onConflictDoUpdate({
      target: qualitySettingsTable.workspaceId,
      set: { ...next, updatedBy: userId, updatedAt: new Date() },
    });
  const changed = (Object.keys(next) as (keyof QualitySettings)[]).filter(
    (key) => next[key] !== current[key],
  );
  if (changed.length > 0) {
    await publishEvent("quality.settings_changed", {
      workspaceId,
      userId,
      changed,
    });
  }
  return next;
}
