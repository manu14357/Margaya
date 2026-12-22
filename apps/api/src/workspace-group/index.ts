import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  deletedWorkspaceGroupSchema,
  workspaceGroupListSchema,
  workspaceGroupSchema,
} from "./response";
import {
  createGroupBody,
  groupParam,
  groupWorkspaceParam,
  renameGroupBody,
  setGroupMembersBody,
} from "./schema";
import {
  createGroup,
  deleteGroup,
  listGroups,
  renameGroup,
  setGroupMembers,
} from "./service";
import "./subscribers";

// Workspace groups (Settings → Groups). Chained onto the role report
// router, so mounted under /workspace. Every member may read the groups
// (they pick them when assigning work); changing them needs the team
// rights owners and admins hold. Guests get 404, like every workspace-wide
// route not on the guest list.

const TAGS = ["Workspaces"];
const read = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ workspace: ["read"] }),
] as const;

const GROUP_DESCRIPTION =
  "A group is a named list of workspace members, picked in one go where work is assigned (the task assignee picker adds everyone in it who may see the task's project). Only current members show; someone who leaves the workspace drops out of every group.";

const listRoute = createRoute({
  method: "get",
  operationId: "listWorkspaceGroups",
  path: "/{workspaceId}/groups",
  tags: TAGS,
  summary: "List workspace groups",
  description: `The workspace's groups by name, each with its members' user ids. Needs workspace:read. ${GROUP_DESCRIPTION}`,
  middleware: [...read] as const,
  request: { params: groupWorkspaceParam },
  responses: {
    200: jsonResponse("The groups", workspaceGroupListSchema),
    403: errorResponse("No workspace access, or missing workspace:read"),
  },
});

const createGroupRoute = createRoute({
  method: "post",
  operationId: "createWorkspaceGroup",
  path: "/{workspaceId}/groups",
  tags: TAGS,
  summary: "Create a workspace group",
  description: `Needs team:create (owners and admins). At most 200 groups per workspace and 500 people per group. ${GROUP_DESCRIPTION}`,
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ team: ["create"] }),
  ] as const,
  request: {
    params: groupWorkspaceParam,
    body: {
      required: true,
      content: { "application/json": { schema: createGroupBody } },
    },
  },
  responses: {
    200: jsonResponse("The new group", workspaceGroupSchema),
    400: errorResponse("Someone is not a member, or more than 500 people"),
    422: errorResponse("The workspace has the most groups it can have"),
    403: errorResponse("No workspace access, or missing team:create"),
    409: errorResponse("A group with this name already exists"),
  },
});

const renameRoute = createRoute({
  method: "patch",
  operationId: "renameWorkspaceGroup",
  path: "/{workspaceId}/groups/{groupId}",
  tags: TAGS,
  summary: "Rename a workspace group",
  description: "Needs team:update (owners and admins).",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ team: ["update"] }),
  ] as const,
  request: {
    params: groupParam,
    body: {
      required: true,
      content: { "application/json": { schema: renameGroupBody } },
    },
  },
  responses: {
    200: jsonResponse("The group after the change", workspaceGroupSchema),
    403: errorResponse("No workspace access, or missing team:update"),
    404: errorResponse("Group not found"),
    409: errorResponse("A group with this name already exists"),
  },
});

const membersRoute = createRoute({
  method: "put",
  operationId: "setWorkspaceGroupMembers",
  path: "/{workspaceId}/groups/{groupId}/members",
  tags: TAGS,
  summary: "Set a workspace group's members",
  description:
    "Replaces the group's member list: people left out leave the group, new ones join it. Every id must be a workspace member. Needs team:update (owners and admins).",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ team: ["update"] }),
  ] as const,
  request: {
    params: groupParam,
    body: {
      required: true,
      content: { "application/json": { schema: setGroupMembersBody } },
    },
  },
  responses: {
    200: jsonResponse("The group after the change", workspaceGroupSchema),
    400: errorResponse("Someone is not a member, or more than 500 people"),
    403: errorResponse("No workspace access, or missing team:update"),
    404: errorResponse("Group not found"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteWorkspaceGroup",
  path: "/{workspaceId}/groups/{groupId}",
  tags: TAGS,
  summary: "Delete a workspace group",
  description:
    "Deletes the group; its people stay workspace members and keep the tasks they were given. Refused while an approval policy names the group as approvers. Needs team:delete (owners and admins).",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ team: ["delete"] }),
  ] as const,
  request: { params: groupParam },
  responses: {
    200: jsonResponse("The deleted group", deletedWorkspaceGroupSchema),
    403: errorResponse("No workspace access, or missing team:delete"),
    404: errorResponse("Group not found"),
    409: errorResponse("An approval policy names the group as approvers"),
  },
});

const workspaceGroups = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listRoute, async (c) =>
    c.json({ groups: await listGroups(c.req.valid("param").workspaceId) }, 200),
  )
  .openapi(createGroupRoute, async (c) =>
    c.json(
      await createGroup({
        workspaceId: c.req.valid("param").workspaceId,
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(renameRoute, async (c) => {
    const { workspaceId, groupId } = c.req.valid("param");
    return c.json(
      await renameGroup({
        workspaceId,
        groupId,
        userId: c.get("userId"),
        name: c.req.valid("json").name,
      }),
      200,
    );
  })
  .openapi(membersRoute, async (c) => {
    const { workspaceId, groupId } = c.req.valid("param");
    return c.json(
      await setGroupMembers({
        workspaceId,
        groupId,
        userId: c.get("userId"),
        memberIds: c.req.valid("json").memberIds,
      }),
      200,
    );
  })
  .openapi(deleteRoute, async (c) => {
    const { workspaceId, groupId } = c.req.valid("param");
    return c.json(
      await deleteGroup({ workspaceId, groupId, userId: c.get("userId") }),
      200,
    );
  });

export default workspaceGroups;
