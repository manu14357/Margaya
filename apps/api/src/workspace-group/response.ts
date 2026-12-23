import { responseTimestamp, z } from "../openapi";

export const workspaceGroupSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    memberIds: z.array(z.string()).openapi({
      description:
        "User ids of the group's people who are still workspace members, in the order they were added.",
    }),
    createdAt: responseTimestamp,
  })
  .openapi("WorkspaceGroup");

export const workspaceGroupListSchema = z
  .object({ groups: z.array(workspaceGroupSchema) })
  .openapi("WorkspaceGroupList");

export const deletedWorkspaceGroupSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedWorkspaceGroup");
