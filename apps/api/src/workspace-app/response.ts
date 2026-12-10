import { nullableResponseTimestamp, z } from "../openapi";
import { appKeySchema } from "./schema";

export const workspaceAppSchema = z
  .object({
    key: appKeySchema,
    enabled: z.boolean(),
    /** False for apps this build lists but does not ship yet. */
    available: z.boolean(),
    requires: z.array(appKeySchema),
    phase: z.number().int(),
    enabledAt: nullableResponseTimestamp,
    disabledAt: nullableResponseTimestamp,
  })
  .openapi("WorkspaceApp");

export const workspaceAppListSchema = z
  .object({
    apps: z.array(workspaceAppSchema),
    /** The apps that are on, for navigation and gates. */
    enabled: z.array(appKeySchema),
  })
  .openapi("WorkspaceAppList");

export const workspaceAppSettingsSchema = z
  .object({
    key: appKeySchema,
    enabled: z.boolean(),
    settings: z.record(z.string(), z.unknown()),
  })
  .openapi("WorkspaceAppSettings");

export const appSwitchRefusalSchema = z
  .object({
    code: z.enum(["APP_REQUIRES", "APP_REQUIRED_BY", "APP_IN_USE"]),
    message: z.string(),
    /** The apps to switch on (APP_REQUIRES) or off (APP_REQUIRED_BY) first. */
    apps: z.array(appKeySchema),
  })
  .openapi("AppSwitchRefusal");
