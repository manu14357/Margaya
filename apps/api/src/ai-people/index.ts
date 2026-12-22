import type { AppKey } from "@margaya/apps";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireAiEnabled, requireAiUse } from "../ai/access";
import { aiErrorResponse, aiStreamResponse, respondWithAi } from "../ai/sse";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requirePeopleApp } from "../people/platform";
import { requireServiceApp } from "../service/platform";
import { serviceJobAccess } from "../service-job/access";
import { requireTrainingApp } from "../training/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { importAccess, matchImport } from "./imports";
import { askAboutPage } from "./page-help";
import {
  ideaGroupsSchema,
  importMatchSchema,
  jobNotesSchema,
  questionDraftsSchema,
} from "./response";
import {
  courseParam,
  groupIdeasBody,
  ideaAnswerBody,
  importMatchBody,
  importParam,
  jobParam,
  jobSummaryBody,
  pageDraftBody,
  pageHelpBody,
  questionsDraftBody,
  suggestionParam,
  workspaceParam,
} from "./schema";
import { draftJobSummary, jobNotes } from "./service-summary";
import { draftIdeaAnswer, groupIdeas } from "./suggestions";
import { draftCoursePage, draftQuestions } from "./training";

// AI for service, people, training, imports and page help, mounted at
// /ai-people. Every route only reads and proposes: what a person keeps is
// saved through the ordinary routes of the module. Each needs ai:use, the
// module's own right and AI switched on for that module.

const TAGS = ["AI"];
type Variables = BaseVariables & {
  workspaceId: string;
  projectId: string;
  importApp: AppKey | null;
};

const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const forApp = (
  app: AppKey,
  gate: ReturnType<typeof requireServiceApp>,
  permission: Record<string, string[]>,
) => [
  requireAiUse,
  requireWorkspacePermission(permission),
  gate,
  requireAiEnabled(app),
];

const service = [
  serviceJobAccess(),
  ...forApp("service", requireServiceApp(), { service_job: ["update"] }),
];
const people = [
  workspaceAccess.fromParam(),
  ...forApp("people", requirePeopleApp(), { suggestion: ["manage"] }),
];
const training = [
  workspaceAccess.fromParam(),
  ...forApp("training", requireTrainingApp(), { training: ["update"] }),
];

const errors = (needs: string) => ({
  400: errorResponse("Invalid body"),
  403: aiErrorResponse(
    `AI_DISABLED (AI off for the instance, workspace, app or project) or AI_ROUTE_BLOCKED; or no workspace access, missing ai:use or ${needs}, or the app is off`,
  ),
  409: aiErrorResponse("AI_NOT_CONFIGURED"),
  429: aiErrorResponse("AI_BUDGET_EXCEEDED or AI_RATE_LIMITED"),
  502: aiErrorResponse("AI_PROVIDER_ERROR: no usable answer came back"),
});

const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

const jobNotesRoute = createRoute({
  method: "get",
  operationId: "listJobNotesForSummary",
  path: "/{workspaceId}/service-jobs/{jobId}/notes",
  tags: TAGS,
  summary: "List a job's notes for a customer summary",
  description:
    "The job's problem, findings and resolution and its newest 50 comments, for the caller to choose what the customer may know. Calls no model. Needs ai:use and service_job:update.",
  middleware: service,
  request: { params: jobParam },
  responses: {
    200: jsonResponse("The notes, oldest first", jobNotesSchema),
    403: errors("service_job:update")[403],
    404: errorResponse("The job does not exist or the caller can't see it"),
  },
});

const jobSummaryRoute = createRoute({
  method: "post",
  operationId: "aiJobSummary",
  path: "/{workspaceId}/service-jobs/{jobId}/summary",
  tags: TAGS,
  summary: "Draft the customer's summary of a job",
  description:
    "What was done, in words for the customer, from the chosen notes only. Members' names, amounts of money, email addresses and phone numbers are taken out before the model reads them. The draft is not saved: the caller puts it in the job's customer message. Needs ai:use and service_job:update. Feature service_assist, fast tier.",
  middleware: service,
  request: { params: jobParam, body: json(jobSummaryBody) },
  responses: {
    200: aiStreamResponse("The message, as plain text."),
    ...errors("service_job:update"),
    404: errorResponse("The job does not exist or the caller can't see it"),
  },
});

const groupIdeasRoute = createRoute({
  method: "post",
  operationId: "aiGroupIdeas",
  path: "/{workspaceId}/suggestions/groups",
  tags: TAGS,
  summary: "Sort open ideas into groups",
  description:
    "Groups of open ideas that ask for the same thing, for the reviewer to look through; nothing is stored or changed. The model gets titles and texts without members' names, never who sent an idea, when, or whether it was anonymous. Reads up to 80 ideas. Needs ai:use and suggestion:manage. Feature people_assist, balanced tier.",
  middleware: people,
  request: { params: workspaceParam, body: json(groupIdeasBody) },
  responses: {
    200: jsonResponse("The groups", ideaGroupsSchema),
    ...errors("suggestion:manage"),
    422: errorResponse("Fewer than three open ideas"),
  },
});

const ideaAnswerRoute = createRoute({
  method: "post",
  operationId: "aiIdeaAnswer",
  path: "/{workspaceId}/suggestions/{suggestionId}/answer-draft",
  tags: TAGS,
  summary: "Draft an answer to an idea",
  description:
    "A reply in the idea's language, for the reviewer to change and send through the ordinary answer route. The model gets the idea's text without members' names and never learns who sent it or that it was anonymous. Needs ai:use and suggestion:manage. Feature people_assist, fast tier.",
  middleware: people,
  request: { params: suggestionParam, body: json(ideaAnswerBody) },
  responses: {
    200: aiStreamResponse("The reply, as plain text."),
    ...errors("suggestion:manage"),
    404: errorResponse("Idea not found"),
  },
});

const questionsRoute = createRoute({
  method: "post",
  operationId: "aiQuestionDrafts",
  path: "/{workspaceId}/courses/{courseId}/questions-draft",
  tags: TAGS,
  summary: "Draft quiz questions for a course",
  description:
    "Questions from the course's pages, one page or the approved text of a controlled document, each with the words that prove its answer. They are drafts: nothing is saved until the trainer approves each one and saves the quiz. A question whose proof is not in the text is marked sure: false. Needs ai:use, training:update, and the right to read the source. Feature training_assist, balanced tier.",
  middleware: training,
  request: { params: courseParam, body: json(questionsDraftBody) },
  responses: {
    200: jsonResponse("The drafts", questionDraftsSchema),
    ...errors("training:update"),
    404: errorResponse("The course, page or document was not found"),
    422: errorResponse("There is no text to work from, or the quiz is full"),
  },
});

const coursePageRoute = createRoute({
  method: "post",
  operationId: "aiCoursePageDraft",
  path: "/{workspaceId}/courses/{courseId}/page-draft",
  tags: TAGS,
  summary: "Draft a course page",
  description:
    "A training page written from a page or the approved text of a controlled document. The trainer reviews it, creates the page and adds it to the course through the ordinary routes. Needs ai:use, training:update, page:create, and the right to read the source. Feature training_assist, balanced tier.",
  middleware: [...training, requireWorkspacePermission({ page: ["create"] })],
  request: { params: courseParam, body: json(pageDraftBody) },
  responses: {
    200: aiStreamResponse("The page, as Markdown, its title first.", {
      sources: z.array(z.string()),
      truncated: z.boolean(),
    }),
    ...errors("training:update and page:create"),
    404: errorResponse("The course, page or document was not found"),
    422: errorResponse("There is no text to work from"),
  },
});

const importRoute = createRoute({
  method: "post",
  operationId: "aiMatchImport",
  path: "/{workspaceId}/imports/{kind}/match",
  tags: TAGS,
  summary: "Match a file's columns to an import",
  description:
    "Which column of a file is which column of the import, and which of its words is which fixed choice. Code matches first and the model gets only what is left: header names with up to three short samples. Money, pay and personal columns, and people files altogether, are sent as header names only. The result is for the person to check; the import itself still checks every row. Needs ai:use and the import's own right. Feature import_assist, fast tier.",
  middleware: [workspaceAccess.fromParam(), requireAiUse, importAccess],
  request: { params: importParam, body: json(importMatchBody) },
  responses: {
    200: jsonResponse("The matches", importMatchSchema),
    ...errors("the import's own right"),
  },
});

const pageHelpRoute = createRoute({
  method: "post",
  operationId: "aiPageHelp",
  path: "/{workspaceId}/page-help",
  tags: TAGS,
  summary: "Ask how a page works",
  description:
    "An answer from the published guides, with links to them. Only the question and the page's name go to the model, nothing the page shows, and no setting is changed. Needs ai:use. Feature page_help, fast tier.",
  middleware: [workspaceAccess.fromParam(), requireAiUse, requireAiEnabled()],
  request: { params: workspaceParam, body: json(pageHelpBody) },
  responses: {
    200: aiStreamResponse("The answer, as Markdown.", {
      sources: z.array(z.object({ title: z.string(), url: z.string() })),
    }),
    ...errors("nothing else"),
    404: errorResponse("The guides have nothing on this"),
  },
});

const aiPeople = apiRouter<Variables>()
  .openapi(jobNotesRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    return c.json({ notes: await jobNotes(jobId) }, 200);
  })
  .openapi(jobSummaryRoute, async (c) => {
    const { jobId } = c.req.valid("param");
    const stream = await draftJobSummary(
      c,
      jobId,
      c.get("projectId"),
      c.req.valid("json"),
    );
    return respondWithAi(c, stream);
  })
  .openapi(groupIdeasRoute, async (c) => {
    const { locale } = c.req.valid("json");
    return c.json(await groupIdeas(callerOf(c), locale), 200);
  })
  .openapi(ideaAnswerRoute, async (c) => {
    const { suggestionId } = c.req.valid("param");
    const stream = await draftIdeaAnswer(
      callerOf(c),
      suggestionId,
      c.req.valid("json"),
    );
    return respondWithAi(c, stream);
  })
  .openapi(questionsRoute, async (c) => {
    const { courseId } = c.req.valid("param");
    return c.json(await draftQuestions(c, courseId, c.req.valid("json")), 200);
  })
  .openapi(coursePageRoute, async (c) => {
    const { courseId } = c.req.valid("param");
    const { stream, sources, truncated } = await draftCoursePage(
      c,
      courseId,
      c.req.valid("json"),
    );
    return respondWithAi(c, stream, { extra: { sources, truncated } });
  })
  .openapi(importRoute, async (c) => {
    const { kind } = c.req.valid("param");
    const { columns } = c.req.valid("json");
    return c.json(
      await matchImport(callerOf(c), c.get("importApp"), kind, columns),
      200,
    );
  })
  .openapi(pageHelpRoute, async (c) => {
    const answer = await askAboutPage(callerOf(c), c.req.valid("json"));
    if (!answer) {
      throw new HTTPException(404, {
        message: "The guides have nothing on this",
      });
    }
    return respondWithAi(c, answer.stream, {
      extra: { sources: answer.sources },
    });
  });

export default aiPeople;
