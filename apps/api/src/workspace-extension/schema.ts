import { z } from "../openapi";

// Request schemas of the extension routes (index.ts).

export const EXTENSION_PLACEMENTS = ["project_tab", "task_button"] as const;
export type ExtensionPlacement = (typeof EXTENSION_PLACEMENTS)[number];
export const MAX_EXTENSIONS = 50;

export const extensionWorkspaceParam = z.object({
  workspaceId: z.string().min(1),
});

export const extensionParam = z.object({
  workspaceId: z.string().min(1),
  extensionId: z.string().min(1),
});

const name = z.string().trim().min(1).max(60).openapi({
  description: "The tab or button label people see.",
});
const url = z.string().trim().min(1).max(2048).openapi({
  description:
    "The page the frame opens: https (http only for localhost). Not this Margaya's own address, and no user name or password in it.",
});
const placement = z.enum(EXTENSION_PLACEMENTS).openapi({
  description:
    "project_tab: an Apps tab on every project; task_button: a button in the task's details.",
});
const permission = z
  .string()
  .trim()
  .regex(/^[a-z_]+:[a-z_]+$/)
  .nullable()
  .openapi({
    description:
      "Only people whose role grants this permission (resource:action, for example quality_issue:read) see it; null for every workspace member.",
  });

export const createExtensionBody = z
  .strictObject({
    name,
    url,
    placement,
    permission: permission.optional(),
  })
  .openapi("CreateWorkspaceExtensionInput");

export const updateExtensionBody = z
  .strictObject({
    name: name.optional(),
    url: url.optional(),
    placement: placement.optional(),
    permission: permission.optional(),
    enabled: z.boolean().optional(),
  })
  .openapi("UpdateWorkspaceExtensionInput", {
    description: "Send what changes; `enabled` alone turns it on or off.",
  });

export const availableExtensionsQuery = z.object({
  placement: z.enum(EXTENSION_PLACEMENTS),
});

export const launchExtensionBody = z
  .strictObject({
    projectId: z.string().min(1).max(64).optional(),
    taskId: z.string().min(1).max(64).optional(),
  })
  .openapi("LaunchWorkspaceExtensionInput", {
    description:
      "Where it opens: a project tab needs projectId, a task button taskId.",
  });
