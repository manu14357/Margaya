import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireScheduleApp } from "../schedule/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  assertSite,
  readCalendars,
  saveSiteCalendar,
  saveWorkspaceHours,
} from "./calendars";
import { listHolidays, putHoliday, removeHoliday } from "./holidays";
import { calendarsSchema, holidayListSchema } from "./response";
import {
  holidayBody,
  holidayParam,
  holidayQuery,
  siteCalendarBody,
  siteParam,
  workspaceHoursBody,
  workspaceParam,
} from "./schema";

// Mounted at /scheduling. Paths: /{workspaceId}/holidays…, /{workspaceId}/calendars….

const TAGS = ["Scheduling"];
const reads = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ schedule: ["read"] }),
  requireScheduleApp(),
];
const writes = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ calendar: ["manage"] }),
  requireScheduleApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the Scheduling app is off in this workspace`,
  );
const holidays200 = jsonResponse("Every holiday, by date", holidayListSchema);
const calendars200 = jsonResponse("The working hours", calendarsSchema);
const refused = {
  400: errorResponse("An invalid field"),
  403: denied("calendar:manage"),
  404: errorResponse("Unknown site"),
};

const listRoute = createRoute({
  method: "get",
  operationId: "listHolidays",
  path: "/{workspaceId}/holidays",
  tags: TAGS,
  summary: "List the holidays",
  description:
    "Days off of the whole workspace and of single sites. Needs schedule:read.",
  middleware: reads,
  request: { params: workspaceParam },
  responses: { 200: holidays200, 403: denied("schedule:read") },
});

const putRoute = createRoute({
  method: "put",
  operationId: "setHoliday",
  path: "/{workspaceId}/holidays/{day}",
  tags: TAGS,
  summary: "Add or rename a holiday",
  description:
    "One per day, for the workspace or for one site. A holiday of the workspace is also one for repeating tasks. Asks for a new plan. Needs calendar:manage.",
  middleware: writes,
  request: { params: holidayParam, body: json(holidayBody) },
  responses: {
    200: holidays200,
    ...refused,
    422: errorResponse("Too many holidays"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteHoliday",
  path: "/{workspaceId}/holidays/{day}",
  tags: TAGS,
  summary: "Remove a holiday",
  description: "Asks for a new plan. Needs calendar:manage.",
  middleware: writes,
  request: { params: holidayParam, query: holidayQuery },
  responses: {
    200: holidays200,
    ...refused,
    404: errorResponse("Unknown site, or no holiday on this day"),
  },
});

const calendarsRoute = createRoute({
  method: "get",
  operationId: "getWorkingCalendars",
  path: "/{workspaceId}/calendars",
  tags: TAGS,
  summary: "Get the working hours",
  description:
    "The workspace's working days and hours, what sites do differently, and the hours each work center ends up with: always on, its own shifts, its site's shifts, its site's calendar or the workspace's, the first that applies. Needs schedule:read.",
  middleware: reads,
  request: { params: workspaceParam },
  responses: { 200: calendars200, 403: denied("schedule:read") },
});

const workspaceRoute = createRoute({
  method: "patch",
  operationId: "updateWorkspaceHours",
  path: "/{workspaceId}/calendars/workspace",
  tags: TAGS,
  summary: "Change the workspace's working days and hours",
  description:
    "The working days are the workspace setting that repeating tasks follow too. Asks for a new plan. Needs calendar:manage.",
  middleware: writes,
  request: { params: workspaceParam, body: json(workspaceHoursBody) },
  responses: {
    200: calendars200,
    400: refused[400],
    403: refused[403],
  },
});

const siteRoute = createRoute({
  method: "patch",
  operationId: "updateSiteCalendar",
  path: "/{workspaceId}/calendars/sites/{siteId}",
  tags: TAGS,
  summary: "Change a site's working days and hours",
  description:
    "Null follows the workspace again. While the site has shifts, they set its hours instead. Asks for a new plan. Needs calendar:manage.",
  middleware: writes,
  request: { params: siteParam, body: json(siteCalendarBody) },
  responses: { 200: calendars200, ...refused },
});

type Variables = BaseVariables & { workspaceId: string };

const router = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json({ holidays: await listHolidays(workspaceId) }, 200);
  })
  .openapi(putRoute, async (c) => {
    const { workspaceId, day } = c.req.valid("param");
    const { name, siteId = null } = c.req.valid("json");
    if (siteId) await assertSite(workspaceId, siteId);
    await putHoliday({
      workspaceId,
      day,
      name,
      siteId,
      userId: c.get("userId"),
    });
    return c.json({ holidays: await listHolidays(workspaceId) }, 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { workspaceId, day } = c.req.valid("param");
    const { siteId = null } = c.req.valid("query");
    if (siteId) await assertSite(workspaceId, siteId);
    await removeHoliday({ workspaceId, day, siteId, userId: c.get("userId") });
    return c.json({ holidays: await listHolidays(workspaceId) }, 200);
  })
  .openapi(calendarsRoute, async (c) =>
    c.json(await readCalendars(c.req.valid("param").workspaceId), 200),
  )
  .openapi(workspaceRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    await saveWorkspaceHours({
      workspaceId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(await readCalendars(workspaceId), 200);
  })
  .openapi(siteRoute, async (c) => {
    const { workspaceId, siteId } = c.req.valid("param");
    await saveSiteCalendar({
      workspaceId,
      siteId,
      userId: c.get("userId"),
      patch: c.req.valid("json"),
    });
    return c.json(await readCalendars(workspaceId), 200);
  });

export default router;
