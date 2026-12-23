import type { Context } from "hono";
import { assertKeyScope, weekReach } from "../attendance/reach";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requirePeopleApp } from "../people/platform";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  approveWeek,
  approveWeeks,
  correctEntry,
  returnWeek,
  submitWeek,
  withdrawWeek,
} from "./actions";
import { weekOfPerson, weeksOfPeople, weeksWaiting } from "./queries";
import {
  approveWeeksSchema,
  timeWeekListSchema,
  timeWeekSchema,
  waitingWeeksSchema,
  weekIdSchema,
} from "./response";
import {
  approveWeeksBody,
  correctEntryBody,
  listWeeksQuery,
  personWeekParam,
  submitWeekBody,
  weekEntryParam,
  weekParam,
  weekReasonBody,
  workspaceParam,
} from "./schema";
import "./records";
import "./subscribers";

// Time weeks, mounted at /people (tag "Time weeks"). Paths:
// /{workspaceId}/weeks….
//
// Every route needs people:read and the People app on. People see and hand in
// their own week; their manager, and whoever has time_week:approve, sees it
// and decides on it. Nobody decides on their own, except an owner of the
// workspace who has no manager (attendance/reach.ts).

const TAGS = ["Time weeks"];
const DENIED =
  "No workspace access, missing people:read, or the People app is off in this workspace";
const NOT_YOURS = `${DENIED}, or neither their manager nor time_week:approve`;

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

const listRoute = createRoute({
  method: "get",
  operationId: "listTimeWeeks",
  path: "/{workspaceId}/weeks",
  tags: TAGS,
  summary: "List a week of everyone",
  description:
    "Everyone you may see with the time they logged, when they were there, what was planned and where their week stands.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: listWeeksQuery },
  responses: {
    200: jsonResponse("The week, per person", timeWeekListSchema),
    400: errorResponse("weekStart is not a Monday"),
    403: errorResponse(DENIED),
    404: errorResponse("Unknown department"),
  },
});

const waitingRoute = createRoute({
  method: "get",
  operationId: "listWaitingTimeWeeks",
  path: "/{workspaceId}/weeks/waiting",
  tags: TAGS,
  summary: "List weeks waiting for you",
  description:
    "Every week that was handed in and that you may decide on, the oldest first, at most 200.",
  middleware: [...READ] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The weeks", waitingWeeksSchema),
    403: errorResponse(DENIED),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getTimeWeek",
  path: "/{workspaceId}/weeks/{userId}/{weekStart}",
  tags: TAGS,
  summary: "Get a person's week",
  description:
    "Their time per task and day with its corrections, next to their attendance. Time in projects you can't see is one line without a name.",
  middleware: [...READ] as const,
  request: { params: personWeekParam },
  responses: {
    200: jsonResponse("The week", timeWeekSchema),
    400: errorResponse("weekStart is not a Monday"),
    403: errorResponse(DENIED),
    404: errorResponse("Unknown person, or one whose hours you can't see"),
  },
});

const submitRoute = createRoute({
  method: "post",
  operationId: "submitTimeWeek",
  path: "/{workspaceId}/weeks/submit",
  tags: TAGS,
  summary: "Hand in your week",
  description:
    "Your own week, for approval. From then on its time entries can't be added, changed or deleted until it comes back.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, body: jsonBody(submitWeekBody) },
  responses: {
    200: jsonResponse("The week", weekIdSchema),
    400: errorResponse("weekStart is not a Monday"),
    403: errorResponse(`${DENIED}, or a key without attendance:update`),
    409: errorResponse(
      "Handed in already, not started yet, a timer still runs, or weeks aren't signed off here",
    ),
  },
});

const decided = {
  200: jsonResponse("The week", weekIdSchema),
  403: errorResponse(NOT_YOURS),
  404: errorResponse("Unknown week, or one of somebody you can't see"),
  409: errorResponse("The week is in another state by now"),
};

const withdrawRoute = createRoute({
  method: "post",
  operationId: "withdrawTimeWeek",
  path: "/{workspaceId}/weeks/{weekId}/withdraw",
  tags: TAGS,
  summary: "Take your week back",
  description: "As long as nobody decided on it.",
  middleware: [...READ] as const,
  request: { params: weekParam },
  responses: decided,
});

const approveRoute = createRoute({
  method: "post",
  operationId: "approveTimeWeek",
  path: "/{workspaceId}/weeks/{weekId}/approve",
  tags: TAGS,
  summary: "Approve a week",
  description:
    "Its hours stay as they are from now on: they change by a correction, or after the week is opened again. For the person's manager and time_week:approve, never for your own week unless you own the workspace and have no manager.",
  middleware: [...READ] as const,
  request: { params: weekParam },
  responses: decided,
});

const approveManyRoute = createRoute({
  method: "post",
  operationId: "approveTimeWeeks",
  path: "/{workspaceId}/weeks/approve",
  tags: TAGS,
  summary: "Approve several weeks",
  description: "Each one on its own; those that can't be say why.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, body: jsonBody(approveWeeksBody) },
  responses: {
    200: jsonResponse("What happened to each", approveWeeksSchema),
    403: errorResponse(NOT_YOURS),
  },
});

const returnRoute = createRoute({
  method: "post",
  operationId: "returnTimeWeek",
  path: "/{workspaceId}/weeks/{weekId}/return",
  tags: TAGS,
  summary: "Send a week back",
  description:
    "With a reason. The person can change the hours and hand it in again.",
  middleware: [...READ] as const,
  request: { params: weekParam, body: jsonBody(weekReasonBody) },
  responses: { ...decided, 400: errorResponse("No reason") },
});

const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenTimeWeek",
  path: "/{workspaceId}/weeks/{weekId}/reopen",
  tags: TAGS,
  summary: "Open an approved week again",
  description:
    "With a reason. The person can change the hours and hands it in again.",
  middleware: [...READ] as const,
  request: { params: weekParam, body: jsonBody(weekReasonBody) },
  responses: { ...decided, 400: errorResponse("No reason") },
});

const correctRoute = createRoute({
  method: "post",
  operationId: "correctTimeEntry",
  path: "/{workspaceId}/weeks/entries/{timeEntryId}/correct",
  tags: TAGS,
  summary: "Correct approved time",
  description:
    "Sets what one time entry of an approved week comes to. The entry stays; a correction entry holds the difference, the reason stays in the week's history, and the costs follow. For whoever may approve the week.",
  middleware: [...READ] as const,
  request: { params: weekEntryParam, body: jsonBody(correctEntryBody) },
  responses: {
    200: jsonResponse("The week", weekIdSchema),
    400: errorResponse("No reason, or nothing would change"),
    403: errorResponse(NOT_YOURS),
    404: errorResponse("Unknown time entry, or one you can't see"),
    409: errorResponse(
      "The week isn't approved, the entry is itself a correction, or the task is locked",
    ),
    422: errorResponse(
      "The entry's day is on or before the Costing lock date (while costing applies to it)",
    ),
  },
});

/** Deciding needs the approval in a narrow key's own scope. */
async function decider(c: Context) {
  assertKeyScope(c, "time_week", "approve");
  return weekReach(c);
}

const router = apiRouter<Variables>()
  .openapi(waitingRoute, async (c) =>
    c.json(await weeksWaiting(await weekReach(c)), 200),
  )
  .openapi(submitRoute, async (c) => {
    assertKeyScope(c, "attendance", "update");
    const id = await submitWeek(
      { workspaceId: c.get("workspaceId"), userId: c.get("userId") },
      c.req.valid("json"),
    );
    return c.json({ id }, 200);
  })
  .openapi(approveManyRoute, async (c) =>
    c.json(
      await approveWeeks(await decider(c), c.req.valid("json").weekIds),
      200,
    ),
  )
  .openapi(correctRoute, async (c) => {
    const id = await correctEntry(
      await decider(c),
      c.req.valid("param").timeEntryId,
      {
        ...c.req.valid("json"),
        hiddenProjectIds: await requestHiddenProjectIds(c),
      },
    );
    return c.json({ id }, 200);
  })
  .openapi(withdrawRoute, async (c) => {
    assertKeyScope(c, "attendance", "update");
    const { weekId } = c.req.valid("param");
    await withdrawWeek(await weekReach(c), weekId);
    return c.json({ id: weekId }, 200);
  })
  .openapi(approveRoute, async (c) => {
    const { weekId } = c.req.valid("param");
    await approveWeek(await decider(c), weekId);
    return c.json({ id: weekId }, 200);
  })
  .openapi(returnRoute, async (c) => {
    const { weekId } = c.req.valid("param");
    const { reason } = c.req.valid("json");
    await returnWeek(await decider(c), weekId, "submitted", reason);
    return c.json({ id: weekId }, 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { weekId } = c.req.valid("param");
    const { reason } = c.req.valid("json");
    await returnWeek(await decider(c), weekId, "approved", reason);
    return c.json({ id: weekId }, 200);
  })
  .openapi(listRoute, async (c) =>
    c.json(await weeksOfPeople(await weekReach(c), c.req.valid("query")), 200),
  )
  .openapi(getRoute, async (c) =>
    c.json(
      await weekOfPerson(await weekReach(c), {
        ...c.req.valid("param"),
        hiddenProjectIds: await requestHiddenProjectIds(c),
      }),
      200,
    ),
  );

export default router;
