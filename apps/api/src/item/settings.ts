import { eq } from "drizzle-orm";
import db from "../database";
import { itemSettingsTable } from "../database/schema";
import { publishEvent } from "../events";
import {
  DEFAULT_ITEM_SETTINGS,
  type NumberMode,
  type ReleaseControl,
} from "./types";

// The Items app's workspace settings. No row means the defaults, so turning
// the app on needs no seeding. Lane contracts read `releaseControl` from
// here (or straight from `item_settings`): the method lock applies it to
// writes on released revisions.

export type ItemSettings = {
  releaseControl: ReleaseControl;
  numberMode: NumberMode;
  updatedAt: Date | null;
};

type Reader = Pick<typeof db, "select">;

/** The workspace's settings, or the defaults when none were saved. */
export async function getItemSettings(
  workspaceId: string,
  reader: Reader = db,
): Promise<ItemSettings> {
  const [row] = await reader
    .select()
    .from(itemSettingsTable)
    .where(eq(itemSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return {
    releaseControl: row?.releaseControl ?? DEFAULT_ITEM_SETTINGS.releaseControl,
    numberMode: row?.numberMode ?? DEFAULT_ITEM_SETTINGS.numberMode,
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function updateItemSettings(input: {
  workspaceId: string;
  userId: string;
  update: Partial<Pick<ItemSettings, "releaseControl" | "numberMode">>;
}): Promise<ItemSettings> {
  const before = await getItemSettings(input.workspaceId);
  const next = {
    releaseControl: input.update.releaseControl ?? before.releaseControl,
    numberMode: input.update.numberMode ?? before.numberMode,
  };
  const changed = (["releaseControl", "numberMode"] as const).filter(
    (key) => next[key] !== before[key],
  );
  if (changed.length === 0) return before;
  await db
    .insert(itemSettingsTable)
    .values({
      workspaceId: input.workspaceId,
      ...next,
      updatedBy: input.userId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: itemSettingsTable.workspaceId,
      set: { ...next, updatedBy: input.userId, updatedAt: new Date() },
    });
  await publishEvent("item.settings_changed", {
    workspaceId: input.workspaceId,
    userId: input.userId,
    changed,
  });
  return getItemSettings(input.workspaceId);
}
