import type { Context } from "hono";
import { csvFile } from "../lot/csv-file";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { peopleReader, seesEmployment } from "../people/access";
import { requirePeopleApp } from "../people/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { clockIn, clockOut, clockState } from "./clock";
import {
  addAttendance,
  correctAttendance,
  reviewAttendance,
  setAttendanceVoided,
} from "./entries";
import {
  attendanceHistory,
  attendanceNow,
  attendanceWeek,
  exportAttendance,
  listAttendance,
} from "./queries";
import { assertKeyScope, attendanceReach } from "./reach";
import {
  attendanceIdSchema,
  attendanceListSchema,
  attendanceNowSchema,
  attendanceWeekSchema,
  clockSchema,
  hoursHistorySchema,
  reviewedSchema,
} from "./response";
import {
  addAttendanceBody,
  attendanceParam,
  attendanceWeekQuery,
  clockBody,
  correctAttendanceBody,
  exportAttendanceQuery,
  listAttendanceQuery,
  nowQuery,
  reasonBody,
  reviewBody,
  workspaceParam,
} from "./schema";
import "./subscribers";

// Attendance, mounted at /people (tag "Attendance"). Paths:
// /{workspaceId}/clock… and /{workspaceId}/attendance….
//
// Every route needs people:read and the People app on. Whose hours a person
// sees and changes is decided in reach.ts: their own, those of the people
// they manage, and everyone's with attendance:read or attendance:update. A
// shared device reaches the clock only (shared-device/scope.ts).

const TAGS = ["Attendance"];
const DENIED =
  "No workspace access, missing people:read, or the People app is off in this workspace";
const REACH =
  "Without attendance:read only your own hours and those of the people you manage.";

type Variables = BaseVariables & { workspaceId: string };

const READ = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ people: ["read"] }),
  requirePeopleApp(),
] as const;

const jsonBody = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const getClockRoute = createRoute({
  method: "get",
  operationId: "getClock",
  path: "/{workspaceId}/clock",
  tags: TAGS,
  summary: "Get your clock",
  description:
    "Whether you are clocked in, your hours today and this week, and your shift.",
  middleware: [...READ] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("Your clock", clockSchema),
    403: errorResponse(DENIED),
  },
});

const clockResponses = {
  200: jsonResponse("Your clock", clockSchema),
  400: errorResponse("leftAt is before you clocked in or in the future"),
  403: errorResponse(`${DENIED}, or a key without attendance:update`),
  409: errorResponse(
    "Clocking is off in this workspace, or you forgot to clock out: send leftAt",
  ),
};

const clockInRoute = createRoute({
  method: "post",
  operationId: "clockIn",
  path: "/{workspaceId}/clock/in",
  tags: TAGS,
  summary: "Clock in",
  description:
    "Clocks you in at the server's time. Already in: nothing changes. After a forgotten clock-out, say in leftAt when you left; that entry is then marked for review.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, body: jsonBody(clockBody) },
  responses: clockResponses,
});

const clockOutRoute = createRoute({
  method: "post",
  operationId: "clockOut",
  path: "/{workspaceId}/clock/out",
  tags: TAGS,
  summary: "Clock out",
  description:
    "Clocks you out at the server's time. Already out: nothing changes. When you have been in for longer than the workspace allows, say in leftAt when you left.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, body: jsonBody(clockBody) },
  responses: clockResponses,
});

const nowRoute = createRoute({
  method: "get",
  operationId: "listWhoIsIn",
  path: "/{workspaceId}/attendance/now",
  tags: TAGS,
  summary: "Who is in now",
  description: `Who is clocked in, away, or expected and not in. ${REACH}`,
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: nowQuery },
  responses: {
    200: jsonResponse("Everyone you may see", attendanceNowSchema),
    403: errorResponse(DENIED),
    404: errorResponse("Unknown department"),
  },
});

const listRoute = createRoute({
  method: "get",
  operationId: "listAttendance",
  path: "/{workspaceId}/attendance",
  tags: TAGS,
  summary: "List attendance",
  description: `The entries of some days, newest first, at most 62 days and 2,000 entries. ${REACH}`,
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: listAttendanceQuery },
  responses: {
    200: jsonResponse("The entries", attendanceListSchema),
    400: errorResponse("An invalid or too long range"),
    403: errorResponse(DENIED),
    404: errorResponse("Unknown department"),
  },
});

const weekRoute = createRoute({
  method: "get",
  operationId: "getAttendanceWeek",
  path: "/{workspaceId}/attendance/week",
  tags: TAGS,
  summary: "Get a week of attendance",
  description: `Hours per person and day of one week, with what was planned and the overtime against the shift. Breaks of the shift are taken off when nobody clocked out for them; stored times are never rounded. ${REACH}`,
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: attendanceWeekQuery },
  responses: {
    200: jsonResponse("The week", attendanceWeekSchema),
    400: errorResponse("weekStart is not a Monday"),
    403: errorResponse(DENIED),
    404: errorResponse("Unknown department"),
  },
});

const exportRoute = createRoute({
  method: "get",
  operationId: "exportAttendance",
  path: "/{workspaceId}/attendance.csv",
  tags: TAGS,
  summary: "Export attendance as CSV",
  description: `One line per entry, at most 366 days and 20,000 lines; the header X-Margaya-Truncated is true when there were more. ${REACH}`,
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: exportAttendanceQuery },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    400: errorResponse("An invalid or too long range"),
    403: errorResponse(DENIED),
    404: errorResponse("Unknown department"),
  },
});

const historyRoute = createRoute({
  method: "get",
  operationId: "getAttendanceHistory",
  path: "/{workspaceId}/attendance/{attendanceId}/history",
  tags: TAGS,
  summary: "Get an entry's history",
  description: "Every correction: the old times, the new ones, who and why.",
  middleware: [...READ] as const,
  request: { params: attendanceParam },
  responses: {
    200: jsonResponse("Newest first", hoursHistorySchema),
    403: errorResponse(DENIED),
    404: errorResponse("Unknown entry, or one of somebody you can't see"),
  },
});

const changed = {
  200: jsonResponse("Saved", attendanceIdSchema),
  400: errorResponse("Times in the wrong order, in the future or too long"),
  403: errorResponse(
    `${DENIED}, somebody else's hours without being their manager or attendance:update, or a key without attendance:update`,
  ),
  404: errorResponse("Unknown entry or person, or one you can't see"),
  409: errorResponse(
    "The times overlap another entry, or the week is handed in or approved",
  ),
};

const addRoute = createRoute({
  method: "post",
  operationId: "addAttendance",
  path: "/{workspaceId}/attendance",
  tags: TAGS,
  summary: "Add hours by hand",
  description:
    "For a day somebody couldn't clock. Your own hours wait for somebody else to look at them.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, body: jsonBody(addAttendanceBody) },
  responses: changed,
});

const correctRoute = createRoute({
  method: "patch",
  operationId: "correctAttendance",
  path: "/{workspaceId}/attendance/{attendanceId}",
  tags: TAGS,
  summary: "Correct an entry",
  description:
    "Changes the times or the note, with a reason. The old values stay in the history.",
  middleware: [...READ] as const,
  request: { params: attendanceParam, body: jsonBody(correctAttendanceBody) },
  responses: changed,
});

const voidRoute = createRoute({
  method: "post",
  operationId: "voidAttendance",
  path: "/{workspaceId}/attendance/{attendanceId}/void",
  tags: TAGS,
  summary: "Take an entry out of the hours",
  description:
    "It stays visible and can be put back. For the person's manager and attendance:update.",
  middleware: [...READ] as const,
  request: { params: attendanceParam, body: jsonBody(reasonBody) },
  responses: changed,
});

const restoreRoute = createRoute({
  method: "post",
  operationId: "restoreAttendance",
  path: "/{workspaceId}/attendance/{attendanceId}/restore",
  tags: TAGS,
  summary: "Put an entry back",
  description: "For the person's manager and attendance:update.",
  middleware: [...READ] as const,
  request: { params: attendanceParam, body: jsonBody(reasonBody) },
  responses: changed,
});

const reviewRoute = createRoute({
  method: "post",
  operationId: "reviewAttendance",
  path: "/{workspaceId}/attendance/review",
  tags: TAGS,
  summary: "Mark entries as looked at",
  description:
    "For entries a person wrote themselves and forgotten clock-outs. Your own are left out, as is what you may not review.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, body: jsonBody(reviewBody) },
  responses: {
    200: jsonResponse("The entries that were marked", reviewedSchema),
    403: errorResponse(DENIED),
  },
});

const caller = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

/** Reading other people's hours with a narrow key needs the read in it. */
async function writer(c: Context) {
  assertKeyScope(c, "attendance", "update");
  return attendanceReach(c);
}

const router = apiRouter<Variables>()
  .openapi(getClockRoute, async (c) => c.json(await clockState(caller(c)), 200))
  .openapi(clockInRoute, async (c) => {
    assertKeyScope(c, "attendance", "update");
    return c.json(await clockIn(caller(c), c.req.valid("json")), 200);
  })
  .openapi(clockOutRoute, async (c) => {
    assertKeyScope(c, "attendance", "update");
    return c.json(await clockOut(caller(c), c.req.valid("json")), 200);
  })
  .openapi(nowRoute, async (c) =>
    c.json(
      await attendanceNow(await attendanceReach(c), c.req.valid("query")),
      200,
    ),
  )
  .openapi(weekRoute, async (c) =>
    c.json(
      await attendanceWeek(await attendanceReach(c), c.req.valid("query")),
      200,
    ),
  )
  .openapi(exportRoute, async (c) => {
    const reader = await peopleReader(c);
    const { rows, truncated } = await exportAttendance(
      await attendanceReach(c),
      {
        ...c.req.valid("query"),
        seesNumber: (personId) => seesEmployment(reader, personId),
      },
    );
    return csvFile("attendance", rows, truncated);
  })
  .openapi(listRoute, async (c) => {
    const { review, ...query } = c.req.valid("query");
    return c.json(
      await listAttendance(await attendanceReach(c), {
        ...query,
        review: review === "true",
      }),
      200,
    );
  })
  .openapi(reviewRoute, async (c) =>
    c.json(
      await reviewAttendance(
        await writer(c),
        c.req.valid("json").attendanceIds,
      ),
      200,
    ),
  )
  .openapi(addRoute, async (c) =>
    c.json(
      { id: await addAttendance(await writer(c), c.req.valid("json")) },
      200,
    ),
  )
  .openapi(historyRoute, async (c) =>
    c.json(
      await attendanceHistory(
        await attendanceReach(c),
        c.req.valid("param").attendanceId,
      ),
      200,
    ),
  )
  .openapi(correctRoute, async (c) =>
    c.json(
      {
        id: await correctAttendance(
          await writer(c),
          c.req.valid("param").attendanceId,
          c.req.valid("json"),
        ),
      },
      200,
    ),
  )
  .openapi(voidRoute, async (c) =>
    c.json(
      {
        id: await setAttendanceVoided(
          await writer(c),
          c.req.valid("param").attendanceId,
          true,
          c.req.valid("json").reason,
        ),
      },
      200,
    ),
  )
  .openapi(restoreRoute, async (c) =>
    c.json(
      {
        id: await setAttendanceVoided(
          await writer(c),
          c.req.valid("param").attendanceId,
          false,
          c.req.valid("json").reason,
        ),
      },
      200,
    ),
  );

export default router;
