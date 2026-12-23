import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { listNotifyGroups, setNotifyGroups } from "./service";
import "./subscribers";
import { MAX_NOTIFY_GROUPS, NOTIFY_TOPICS } from "./topics";

// Notification groups (tag "Notification groups"): which workspace groups
// hear of a module event, set in the module's settings. Mounted under
// /workspace. Needs workspace:manage_settings, like the module settings.

const TAGS = ["Notification groups"];

const topicSchema = z.enum(NOTIFY_TOPICS).openapi({
  description:
    "calibration_due: a gauge falls due (Quality). maintenance_order: a new maintenance order (Maintenance). work_order_completed: a work order is finished (Production).",
});

const notifyTopicSchema = z
  .object({
    topic: topicSchema,
    appKey: z.string(),
    appEnabled: z.boolean().openapi({
      description: "Nothing is sent while the topic's app is off.",
    }),
    groups: z
      .array(z.object({ id: z.string(), name: z.string() }))
      .openapi({ description: "Groups whose people are told." }),
  })
  .openapi("NotifyGroupTopic");

const notifyGroupListSchema = z
  .object({ topics: z.array(notifyTopicSchema) })
  .openapi("NotifyGroupList");

const workspaceParam = z.object({ workspaceId: z.string() });
const topicParam = z.object({ workspaceId: z.string(), topic: topicSchema });
const setBody = z
  .object({
    groupIds: z
      .array(z.string().min(1).max(64))
      .max(MAX_NOTIFY_GROUPS)
      .openapi({ description: "Workspace groups; an empty list tells none." }),
  })
  .openapi("SetNotifyGroupsRequest");

const middleware = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ workspace: ["manage_settings"] }),
] as const;

const listRoute = createRoute({
  method: "get",
  operationId: "listNotifyGroups",
  path: "/{workspaceId}/notify-groups",
  tags: TAGS,
  summary: "List notification groups",
  description:
    "For each module event that can be sent to groups, the groups that hear of it. The people in a group are told only while they are members and may read the record (gauges, maintenance, work orders), and never about what they did themselves. Needs workspace:manage_settings.",
  middleware: [...middleware] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The topics and their groups", notifyGroupListSchema),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const setRoute = createRoute({
  method: "put",
  operationId: "setNotifyGroups",
  path: "/{workspaceId}/notify-groups/{topic}",
  tags: TAGS,
  summary: "Set the groups told of a module event",
  description:
    "Replaces the groups told of the event. Needs workspace:manage_settings.",
  middleware: [...middleware] as const,
  request: {
    params: topicParam,
    body: {
      required: true,
      content: { "application/json": { schema: setBody } },
    },
  },
  responses: {
    200: jsonResponse("The topic with its groups", notifyTopicSchema),
    400: errorResponse("A group is not in this workspace"),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const notifyGroups = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listRoute, async (c) =>
    c.json(await listNotifyGroups(c.get("workspaceId")), 200),
  )
  .openapi(setRoute, async (c) => {
    const topic = await setNotifyGroups({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      topic: c.req.valid("param").topic,
      groupIds: c.req.valid("json").groupIds,
    });
    if (!topic) throw new Error("Notification topic vanished");
    return c.json(topic, 200);
  });

export default notifyGroups;
