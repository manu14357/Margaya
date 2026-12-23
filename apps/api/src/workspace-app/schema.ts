import { APP_KEYS } from "@margaya/apps";
import { z } from "../openapi";

export const workspaceIdParam = z.object({ workspaceId: z.string() });

export const appKeySchema = z.enum(APP_KEYS).openapi({
  description: "An app's stable key, from the app registry",
});

export const workspaceAppParam = z.object({
  workspaceId: z.string(),
  appKey: appKeySchema,
});

export const setWorkspaceAppBody = z.object({
  enabled: z.boolean().openapi({
    description:
      "true switches the app on, false switches it off. Off hides the app and refuses its routes; its data stays.",
  }),
});

export const updateAppSettingsBody = z.object({
  settings: z.record(z.string(), z.unknown()).openapi({
    description:
      "The fields to change. They are merged into the stored settings and the result is checked against the app's own settings schema.",
  }),
});
