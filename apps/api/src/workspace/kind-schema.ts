import { APP_KEYS, WORKSPACE_KINDS } from "@margaya/apps";
import { z } from "../openapi";

export const workspaceKindSchema = z.enum(WORKSPACE_KINDS).openapi({
  description:
    "What the workspace is for: projects (work tools only), manufacturing (the plant apps, and the plant dashboard as home) or both. It picks the starting apps and what is shown; permissions still decide what is allowed. Workspaces made before the type existed are both.",
  example: "both",
});

const appKey = z.enum(APP_KEYS);

export const workspaceKindBody = z.object({ kind: workspaceKindSchema });

export const workspaceKindQuery = z.object({ kind: workspaceKindSchema });

export const workspaceKindPreviewSchema = z
  .object({
    from: workspaceKindSchema,
    to: workspaceKindSchema,
    turnOn: z.array(appKey).openapi({
      description: "Apps the switch turns on, requirements first.",
    }),
    turnOff: z.array(appKey).openapi({
      description:
        "Apps the switch turns off. They are hidden and their routes refuse; every record stays and comes back when the app is on again.",
    }),
    kept: z
      .array(
        z.object({
          key: appKey,
          reason: z.string().optional().openapi({
            description:
              "The app's own reason to stay on, for example stock tracked by batch still on hand.",
          }),
          neededBy: appKey.optional().openapi({
            description:
              "Set instead of reason when the app stays on only because this kept app needs it.",
          }),
        }),
      )
      .openapi({
        description:
          "Apps the switch would turn off but leaves on: each with its own reason, or with the kept app that needs it.",
      }),
  })
  .openapi("WorkspaceKindPreview");

export const workspaceKindResultSchema = workspaceKindPreviewSchema
  .extend({ kind: workspaceKindSchema })
  .openapi("WorkspaceKindResult");

export const workspaceKindStateSchema = z
  .object({ kind: workspaceKindSchema })
  .openapi("WorkspaceKind");
