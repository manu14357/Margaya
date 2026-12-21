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
import { canSeeMemberEmails } from "../workspace/member-emails";
import workspaceGroups from "../workspace-group";
import { whoCan } from "./who-can";

// The "who can do X" report on the roles settings page. Mounted under
// /workspace.

const whoCanQuery = z.object({
  permission: z.string().min(3).max(100).openapi({
    description: "A permission as resource:action, for example task:delete.",
    example: "task:delete",
  }),
});

const whoCanSchema = z
  .object({
    permission: z.string(),
    roles: z.array(
      z.object({
        role: z.string(),
        grants: z.boolean(),
        memberCount: z.number().int(),
      }),
    ),
    members: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        email: z.string().nullable().openapi({
          description:
            "Left out (null) when the workspace shows emails to admins only and you can't see them.",
        }),
        image: z.string().nullable(),
        kind: z.enum(["person", "agent"]),
        role: z.string(),
        projectsOnly: z.boolean().openapi({
          description:
            "A guest: the permission applies only inside projects they were added to.",
        }),
      }),
    ),
  })
  .openapi("WhoCanReport");

const whoCanRoute = createRoute({
  method: "get",
  operationId: "getWhoCanReport",
  path: "/{workspaceId}/roles/who-can",
  tags: ["Workspaces"],
  summary: "Who can do something",
  description:
    "The members whose workspace role grants one permission, and every role with whether it grants it. Uses the same rules as request checks: the workspace's stored role first, else the built-in role. Project roles can narrow it further inside restricted projects, and instance admins are not listed. Needs ac:update (owners and admins).",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ ac: ["update"] }),
  ] as const,
  request: {
    params: z.object({ workspaceId: z.string() }),
    query: whoCanQuery,
  },
  responses: {
    200: jsonResponse("The report", whoCanSchema),
    400: errorResponse("An unknown permission"),
    403: errorResponse("No workspace access, or missing ac:update"),
  },
});

const roleReport = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(whoCanRoute, async (c) =>
    c.json(
      await whoCan({
        workspaceId: c.get("workspaceId"),
        permission: c.req.valid("query").permission,
        seesEmails: await canSeeMemberEmails(c),
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  // Groups: /workspace/{workspaceId}/groups.
  .route("/", workspaceGroups);

export default roleReport;
