import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  type ApiKey,
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  assignmentRoster,
  createAssignments,
  deleteAssignment,
  listAssignments,
  personCompletions,
  recordCompletion,
  removeCompletion,
  updateAssignment,
} from "./assignments";
import {
  courseDetail,
  createCourse,
  deleteCourse,
  listCourses,
  saveQuestions,
  setCourseStatus,
  updateCourse,
} from "./courses";
import { markRead, myTraining, openMyCourse, submitAttempt } from "./learner";
import { tellNewAssignments } from "./notices";
import { requireTrainingApp } from "./platform";
import {
  assignmentListSchema,
  assignmentUpdatedSchema,
  assignResultSchema,
  attemptResultSchema,
  completionCreatedSchema,
  completionRemovedSchema,
  courseDetailSchema,
  courseListSchema,
  deletedSchema,
  markReadSchema,
  myCourseSchema,
  myTrainingSchema,
  personTrainingSchema,
  questionListSchema,
  rosterSchema,
} from "./response";
import {
  assignmentParam,
  attemptBody,
  completionParam,
  courseParam,
  courseStatusBody,
  createAssignmentsBody,
  createCourseBody,
  listCoursesQuery,
  personParam,
  questionsBody,
  recordCompletionBody,
  updateAssignmentBody,
  updateCourseBody,
  workspaceParam,
} from "./schema";
import { ASSIGNMENT_NOT_FOUND, COURSE_NOT_FOUND } from "./types";
import "./subscribers";
import "./audit";

// The Training app, mounted at /training. Authors need training:create,
// update and delete; assigning, recording completions and seeing results
// need training:assign. Everyone reaches their own training (/my) without
// a role; an API key still needs training:read in its scope.

const TAGS = ["Training"];
type Variables = BaseVariables & { workspaceId: string };

const READ = { training: ["read"] };
const CREATE = { training: ["create"] };
const UPDATE = { training: ["update"] };
const DELETE = { training: ["delete"] };
const ASSIGN = { training: ["assign"] };

const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireTrainingApp(),
];

/** My own training needs no role; a key made for something else is stopped. */
async function keyMayTrain(c: Context, next: Next) {
  const scope = (c.get("apiKey") as ApiKey | undefined)?.permissions;
  if (scope && !scope.training?.includes("read")) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  return next();
}
const own = [workspaceAccess.fromParam(), keyMayTrain, requireTrainingApp()];

/** A person's completions: their own, or with training:assign. */
async function ownOrAssign(c: Context, next: Next) {
  const scope = (c.get("apiKey") as ApiKey | undefined)?.permissions;
  const inScope = !scope || scope.training?.includes("read");
  if (inScope && c.req.param("userId") === c.get("userId")) return next();
  return requireWorkspacePermission(ASSIGN)(c, next);
}

const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`Missing ${permission}, or the Training app is off`);
const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

// --- courses ---------------------------------------------------------------

const listCoursesRoute = createRoute({
  method: "get",
  operationId: "listTrainingCourses",
  path: "/{workspaceId}/courses",
  tags: TAGS,
  summary: "List training courses",
  description: "Every course by title, with counts. Needs training:read.",
  middleware: access(READ),
  request: { params: workspaceParam, query: listCoursesQuery },
  responses: {
    200: jsonResponse("The courses", courseListSchema),
    403: denied("training:read"),
  },
});

const createCourseRoute = createRoute({
  method: "post",
  operationId: "createTrainingCourse",
  path: "/{workspaceId}/courses",
  tags: TAGS,
  summary: "Create a training course",
  description:
    "A draft course. Pages must be shared pages of projects the caller sees. Needs training:create.",
  middleware: access(CREATE),
  request: { params: workspaceParam, body: json(createCourseBody) },
  responses: {
    201: jsonResponse("The course", courseDetailSchema),
    400: errorResponse("An invalid field"),
    403: denied("training:create"),
    404: errorResponse("A page, skill or person was not found"),
    409: errorResponse("Another course has this title"),
  },
});

const getCourseRoute = createRoute({
  method: "get",
  operationId: "getTrainingCourse",
  path: "/{workspaceId}/courses/{courseId}",
  tags: TAGS,
  summary: "Get a training course",
  description:
    "The course with its pages and quiz. The right answers are filled in only for training:update. Needs training:read.",
  middleware: access(READ),
  request: { params: courseParam },
  responses: {
    200: jsonResponse("The course", courseDetailSchema),
    403: denied("training:read"),
    404: errorResponse(COURSE_NOT_FOUND),
  },
});

const updateCourseRoute = createRoute({
  method: "patch",
  operationId: "updateTrainingCourse",
  path: "/{workspaceId}/courses/{courseId}",
  tags: TAGS,
  summary: "Update a training course",
  description:
    "Changes the fields sent. An archived course is read-only. Needs training:update.",
  middleware: access(UPDATE),
  request: { params: courseParam, body: json(updateCourseBody) },
  responses: {
    200: jsonResponse("The course", courseDetailSchema),
    400: errorResponse("An invalid field"),
    403: denied("training:update"),
    404: errorResponse(COURSE_NOT_FOUND),
    409: errorResponse("The title is taken, or the course is archived"),
  },
});

const courseStatusRoute = createRoute({
  method: "post",
  operationId: "setTrainingCourseStatus",
  path: "/{workspaceId}/courses/{courseId}/status",
  tags: TAGS,
  summary: "Publish, archive or reopen a course",
  description:
    "active publishes it (it needs a page or a question), archived puts it away, draft takes it back while nobody is assigned. Needs training:update.",
  middleware: access(UPDATE),
  request: { params: courseParam, body: json(courseStatusBody) },
  responses: {
    200: jsonResponse("The course", courseDetailSchema),
    403: denied("training:update"),
    404: errorResponse(COURSE_NOT_FOUND),
    409: errorResponse("People are assigned, so it can't go back to draft"),
    422: errorResponse("The course has nothing to take yet"),
  },
});

const deleteCourseRoute = createRoute({
  method: "delete",
  operationId: "deleteTrainingCourse",
  path: "/{workspaceId}/courses/{courseId}",
  tags: TAGS,
  summary: "Delete a training course",
  description:
    "Only a course without assignments or completions; archive the others. Needs training:delete.",
  middleware: access(DELETE),
  request: { params: courseParam },
  responses: {
    200: jsonResponse("Deleted", deletedSchema),
    403: denied("training:delete"),
    404: errorResponse(COURSE_NOT_FOUND),
    409: errorResponse("The course has assignments or completions"),
  },
});

const saveQuestionsRoute = createRoute({
  method: "put",
  operationId: "saveTrainingQuestions",
  path: "/{workspaceId}/courses/{courseId}/questions",
  tags: TAGS,
  summary: "Save a course's quiz",
  description:
    "Replaces the quiz with the questions sent, in their order. Questions keep the ids sent back. Needs training:update.",
  middleware: access(UPDATE),
  request: { params: courseParam, body: json(questionsBody) },
  responses: {
    200: jsonResponse("The quiz", questionListSchema),
    400: errorResponse("A question can't be saved"),
    403: denied("training:update"),
    404: errorResponse(COURSE_NOT_FOUND),
    409: errorResponse("The course is archived"),
  },
});

// --- assignments and results ---------------------------------------------

const listAssignmentsRoute = createRoute({
  method: "get",
  operationId: "listTrainingAssignments",
  path: "/{workspaceId}/courses/{courseId}/assignments",
  tags: TAGS,
  summary: "List a course's assignments",
  description:
    "Who the course is assigned to, with how many people are done and overdue. Needs training:read.",
  middleware: access(READ),
  request: { params: courseParam },
  responses: {
    200: jsonResponse("The assignments", assignmentListSchema),
    403: denied("training:read"),
    404: errorResponse(COURSE_NOT_FOUND),
  },
});

const assignRoute = createRoute({
  method: "post",
  operationId: "assignTrainingCourse",
  path: "/{workspaceId}/courses/{courseId}/assignments",
  tags: TAGS,
  summary: "Assign a course",
  description:
    "Assigns a published course to people, departments or the holders of a skill, with a due day. A target that already has an open assignment of the course is skipped. People are told at once. Needs training:assign.",
  middleware: access(ASSIGN),
  request: { params: courseParam, body: json(createAssignmentsBody) },
  responses: {
    201: jsonResponse("What was assigned", assignResultSchema),
    400: errorResponse("An invalid field"),
    403: denied("training:assign"),
    404: errorResponse("The course or a target was not found"),
    409: errorResponse("The course isn't published"),
  },
});

const updateAssignmentRoute = createRoute({
  method: "patch",
  operationId: "updateTrainingAssignment",
  path: "/{workspaceId}/assignments/{assignmentId}",
  tags: TAGS,
  summary: "Change an assignment",
  description: "A new due day or note. Needs training:assign.",
  middleware: access(ASSIGN),
  request: { params: assignmentParam, body: json(updateAssignmentBody) },
  responses: {
    200: jsonResponse("The assignment", assignmentUpdatedSchema),
    400: errorResponse("An invalid field"),
    403: denied("training:assign"),
    404: errorResponse(ASSIGNMENT_NOT_FOUND),
  },
});

const deleteAssignmentRoute = createRoute({
  method: "delete",
  operationId: "deleteTrainingAssignment",
  path: "/{workspaceId}/assignments/{assignmentId}",
  tags: TAGS,
  summary: "Remove an assignment",
  description:
    "Nobody has to take the course for it any more. Completions stay in each person's history. Needs training:assign.",
  middleware: access(ASSIGN),
  request: { params: assignmentParam },
  responses: {
    200: jsonResponse("Removed", deletedSchema),
    403: denied("training:assign"),
    404: errorResponse(ASSIGNMENT_NOT_FOUND),
  },
});

const rosterRoute = createRoute({
  method: "get",
  operationId: "getTrainingRoster",
  path: "/{workspaceId}/assignments/{assignmentId}/people",
  tags: TAGS,
  summary: "Results of an assignment",
  description:
    "Each person of the assignment now, and people who finished it before they left it: state, day done, how, score and tries. Needs training:assign.",
  middleware: access(ASSIGN),
  request: { params: assignmentParam },
  responses: {
    200: jsonResponse("The people", rosterSchema),
    403: denied("training:assign"),
    404: errorResponse(ASSIGNMENT_NOT_FOUND),
  },
});

const recordCompletionRoute = createRoute({
  method: "post",
  operationId: "recordTrainingCompletion",
  path: "/{workspaceId}/assignments/{assignmentId}/completions",
  tags: TAGS,
  summary: "Mark a person complete",
  description:
    "Records that a person of the assignment finished it, for training held elsewhere. Gives the course's skill. Needs training:assign.",
  middleware: access(ASSIGN),
  request: { params: assignmentParam, body: json(recordCompletionBody) },
  responses: {
    201: jsonResponse("Recorded", completionCreatedSchema),
    400: errorResponse("An invalid field"),
    403: denied("training:assign"),
    404: errorResponse("The assignment or the person was not found"),
    409: errorResponse("Already done"),
    422: errorResponse("The person isn't part of this assignment"),
  },
});

const removeCompletionRoute = createRoute({
  method: "delete",
  operationId: "removeTrainingCompletion",
  path: "/{workspaceId}/completions/{completionId}",
  tags: TAGS,
  summary: "Remove a completion",
  description:
    "Takes back a completion. A skill it gave goes too, unless another completion backs it. Needs training:assign.",
  middleware: access(ASSIGN),
  request: { params: completionParam },
  responses: {
    200: jsonResponse("Removed", completionRemovedSchema),
    403: denied("training:assign"),
    404: errorResponse("Completion not found"),
  },
});

const personTrainingRoute = createRoute({
  method: "get",
  operationId: "getPersonTraining",
  path: "/{workspaceId}/people/{userId}/completions",
  tags: TAGS,
  summary: "A person's completed training",
  description:
    "Courses a person finished, newest first, with scores. One's own, or with training:assign.",
  middleware: [workspaceAccess.fromParam(), ownOrAssign, requireTrainingApp()],
  request: { params: personParam },
  responses: {
    200: jsonResponse("The completions", personTrainingSchema),
    403: denied("training:assign"),
  },
});

// --- my training -------------------------------------------------------------

const myRoute = createRoute({
  method: "get",
  operationId: "getMyTraining",
  path: "/{workspaceId}/my",
  tags: TAGS,
  summary: "My training",
  description:
    "Courses assigned to the caller, their department or a skill they hold, with due days and state. No role needed.",
  middleware: own,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("My assignments", myTrainingSchema),
    403: denied("training:read in the key's scope"),
  },
});

const myCourseRoute = createRoute({
  method: "get",
  operationId: "openMyTrainingCourse",
  path: "/{workspaceId}/my/{assignmentId}",
  tags: TAGS,
  summary: "Open an assigned course",
  description:
    "The course to take: its pages with their text and the quiz, without the answers. Only for people of the assignment.",
  middleware: own,
  request: { params: assignmentParam },
  responses: {
    200: jsonResponse("The course", myCourseSchema),
    403: denied("training:read in the key's scope"),
    404: errorResponse(ASSIGNMENT_NOT_FOUND),
  },
});

const attemptRoute = createRoute({
  method: "post",
  operationId: "submitTrainingAttempt",
  path: "/{workspaceId}/my/{assignmentId}/attempts",
  tags: TAGS,
  summary: "Hand in the quiz",
  description:
    "Grades the answers on the server. A pass completes the course and gives its skill. Refused when no tries are left.",
  middleware: own,
  request: { params: assignmentParam, body: json(attemptBody) },
  responses: {
    200: jsonResponse("The result", attemptResultSchema),
    403: denied("training:read in the key's scope"),
    404: errorResponse(ASSIGNMENT_NOT_FOUND),
    409: errorResponse("Already done, no tries left, or no quiz"),
  },
});

const markReadRoute = createRoute({
  method: "post",
  operationId: "markTrainingRead",
  path: "/{workspaceId}/my/{assignmentId}/read",
  tags: TAGS,
  summary: "Mark a course as read",
  description: "Completes a course that has no quiz.",
  middleware: own,
  request: { params: assignmentParam },
  responses: {
    200: jsonResponse("Done", markReadSchema),
    403: denied("training:read in the key's scope"),
    404: errorResponse(ASSIGNMENT_NOT_FOUND),
    409: errorResponse("Already done, or the course has a quiz"),
  },
});

const training = apiRouter<Variables>()
  .openapi(listCoursesRoute, async (c) => {
    const { workspaceId } = callerOf(c);
    return c.json(
      { courses: await listCourses(workspaceId, c.req.valid("query")) },
      200,
    );
  })
  .openapi(createCourseRoute, async (c) => {
    const caller = callerOf(c);
    const row = await createCourse(caller, c.req.valid("json"));
    return c.json(await courseDetail(caller, row.id, true), 201);
  })
  .openapi(getCourseRoute, async (c) => {
    const withKey = await hasWorkspacePermission(c, UPDATE);
    return c.json(
      await courseDetail(callerOf(c), c.req.valid("param").courseId, withKey),
      200,
    );
  })
  .openapi(updateCourseRoute, async (c) => {
    const caller = callerOf(c);
    const { courseId } = c.req.valid("param");
    await updateCourse(caller, courseId, c.req.valid("json"));
    return c.json(await courseDetail(caller, courseId, true), 200);
  })
  .openapi(courseStatusRoute, async (c) => {
    const caller = callerOf(c);
    const { courseId } = c.req.valid("param");
    await setCourseStatus(caller, courseId, c.req.valid("json").status);
    return c.json(await courseDetail(caller, courseId, true), 200);
  })
  .openapi(deleteCourseRoute, async (c) =>
    c.json(await deleteCourse(callerOf(c), c.req.valid("param").courseId), 200),
  )
  .openapi(saveQuestionsRoute, async (c) => {
    const questions = await saveQuestions(
      callerOf(c),
      c.req.valid("param").courseId,
      c.req.valid("json").questions,
    );
    return c.json({ questions }, 200);
  })
  .openapi(listAssignmentsRoute, async (c) => {
    const { workspaceId } = callerOf(c);
    return c.json(
      {
        assignments: await listAssignments(
          workspaceId,
          c.req.valid("param").courseId,
        ),
      },
      200,
    );
  })
  .openapi(assignRoute, async (c) => {
    const caller = callerOf(c);
    const result = await createAssignments(
      caller,
      c.req.valid("param").courseId,
      c.req.valid("json"),
    );
    try {
      await tellNewAssignments(caller.workspaceId, result.assignmentIds);
    } catch (error) {
      // The hourly pass tells them; assigning never fails on a notice.
      console.error("training: failed to tell about a new assignment", error);
    }
    return c.json(result, 201);
  })
  .openapi(updateAssignmentRoute, async (c) => {
    const row = await updateAssignment(
      callerOf(c),
      c.req.valid("param").assignmentId,
      c.req.valid("json"),
    );
    return c.json({ id: row.id, dueOn: row.dueOn, note: row.note }, 200);
  })
  .openapi(deleteAssignmentRoute, async (c) =>
    c.json(
      await deleteAssignment(callerOf(c), c.req.valid("param").assignmentId),
      200,
    ),
  )
  .openapi(rosterRoute, async (c) => {
    const { workspaceId } = callerOf(c);
    return c.json(
      {
        people: await assignmentRoster(
          workspaceId,
          c.req.valid("param").assignmentId,
        ),
      },
      200,
    );
  })
  .openapi(recordCompletionRoute, async (c) =>
    c.json(
      await recordCompletion(
        callerOf(c),
        c.req.valid("param").assignmentId,
        c.req.valid("json"),
      ),
      201,
    ),
  )
  .openapi(removeCompletionRoute, async (c) =>
    c.json(
      await removeCompletion(callerOf(c), c.req.valid("param").completionId),
      200,
    ),
  )
  .openapi(personTrainingRoute, async (c) => {
    const { workspaceId } = callerOf(c);
    return c.json(
      {
        completions: await personCompletions(
          workspaceId,
          c.req.valid("param").userId,
        ),
      },
      200,
    );
  })
  .openapi(myRoute, async (c) =>
    c.json({ assignments: await myTraining(callerOf(c)) }, 200),
  )
  .openapi(myCourseRoute, async (c) =>
    c.json(
      await openMyCourse(callerOf(c), c.req.valid("param").assignmentId),
      200,
    ),
  )
  .openapi(attemptRoute, async (c) =>
    c.json(
      await submitAttempt(
        callerOf(c),
        c.req.valid("param").assignmentId,
        c.req.valid("json").answers,
      ),
      200,
    ),
  )
  .openapi(markReadRoute, async (c) =>
    c.json(await markRead(callerOf(c), c.req.valid("param").assignmentId), 200),
  );

export default training;
