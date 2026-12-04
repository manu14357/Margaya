import { eq } from "drizzle-orm";
import db from "../database";
import { sharedDeviceSettingsTable } from "../database/schema";
import { DEFAULT_IDLE_MINUTES } from "./session";

export type SharedDeviceSettings = {
  enabled: boolean;
  pinRequired: boolean;
  idleMinutes: number;
};

export const DEFAULT_SHARED_DEVICE_SETTINGS: SharedDeviceSettings = {
  enabled: false,
  pinRequired: false,
  idleMinutes: DEFAULT_IDLE_MINUTES,
};

/** A workspace's shared-device policy; off until an admin turns it on. */
export async function sharedDeviceSettings(
  workspaceId: string,
): Promise<SharedDeviceSettings> {
  const [row] = await db
    .select({
      enabled: sharedDeviceSettingsTable.enabled,
      pinRequired: sharedDeviceSettingsTable.pinRequired,
      idleMinutes: sharedDeviceSettingsTable.idleMinutes,
    })
    .from(sharedDeviceSettingsTable)
    .where(eq(sharedDeviceSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return row ?? DEFAULT_SHARED_DEVICE_SETTINGS;
}
