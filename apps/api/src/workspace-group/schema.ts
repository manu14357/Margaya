import { z } from "../openapi";

// Request schemas of the groups routes (index.ts).

export const GROUP_NAME_MAX = 80;
/** Groups a workspace may hold, and people a group may hold. */
export const MAX_GROUPS = 200;
export const MAX_GROUP_MEMBERS = 500;

export const groupWorkspaceParam = z.object({ workspaceId: z.string().min(1) });

export const groupParam = z.object({
  workspaceId: z.string().min(1),
  groupId: z.string().min(1),
});

const name = z.string().trim().min(1).max(GROUP_NAME_MAX).openapi({
  description: "Unique in the workspace, ignoring case.",
});

const memberIds = z
  .array(z.string().min(1).max(64))
  .max(MAX_GROUP_MEMBERS)
  .openapi({
    description: `Workspace members' user ids, at most ${MAX_GROUP_MEMBERS}.`,
  });

export const createGroupBody = z
  .strictObject({ name, memberIds: memberIds.optional() })
  .openapi("CreateWorkspaceGroupInput");

export const renameGroupBody = z
  .strictObject({ name })
  .openapi("RenameWorkspaceGroupInput");

export const setGroupMembersBody = z
  .strictObject({ memberIds })
  .openapi("SetWorkspaceGroupMembersInput", {
    description:
      "The group's whole member list: people left out leave the group.",
  });
