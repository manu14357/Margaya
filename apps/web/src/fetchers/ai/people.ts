import { type AiStreamHandlers, client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { ok, streamAiRoute } from "./ai";

// AI help in Service, People and Training, for import files and on a page.
// Every answer is a proposal; what a person keeps is saved by the module's
// own requests.

const root = () => client["ai-people"][":workspaceId"];
type Root = ReturnType<typeof root>;
type Course = Root["courses"][":courseId"];

type StreamOptions = AiStreamHandlers & { signal?: AbortSignal };
const at = (workspaceId: string, path: string) =>
  `/ai-people/${encodeURIComponent(workspaceId)}/${path}`;

export type AiLocale = NonNullable<
  InferRequestType<Root["page-help"]["$post"]>["json"]["locale"]
>;

// --- Service jobs ------------------------------------------------------------

export type JobNote = InferResponseType<
  Root["service-jobs"][":jobId"]["notes"]["$get"],
  200
>["notes"][number];

export async function listJobNotes(workspaceId: string, jobId: string) {
  const { notes } = await ok(
    await root()["service-jobs"][":jobId"].notes.$get({
      param: { workspaceId, jobId },
    }),
  );
  return notes;
}

export function streamJobSummary(
  input: {
    workspaceId: string;
    jobId: string;
    noteIds: string[];
    locale?: AiLocale;
  },
  options: StreamOptions,
) {
  const { workspaceId, jobId, ...body } = input;
  return streamAiRoute(
    at(workspaceId, `service-jobs/${encodeURIComponent(jobId)}/summary`),
    body,
    options,
  );
}

// --- Suggestion box ----------------------------------------------------------

export type IdeaGroups = InferResponseType<
  Root["suggestions"]["groups"]["$post"],
  200
>;

export async function groupIdeas(workspaceId: string, locale?: AiLocale) {
  return ok(
    await root().suggestions.groups.$post({
      param: { workspaceId },
      json: { locale },
    }),
  );
}

export function streamIdeaAnswer(
  input: {
    workspaceId: string;
    suggestionId: string;
    points?: string;
    locale?: AiLocale;
  },
  options: StreamOptions,
) {
  const { workspaceId, suggestionId, ...body } = input;
  return streamAiRoute(
    at(
      workspaceId,
      `suggestions/${encodeURIComponent(suggestionId)}/answer-draft`,
    ),
    body,
    options,
  );
}

// --- Training ------------------------------------------------------------------

export type QuestionDrafts = InferResponseType<
  Course["questions-draft"]["$post"],
  200
>;
export type QuestionDraft = QuestionDrafts["questions"][number];
export type QuestionSource = InferRequestType<
  Course["questions-draft"]["$post"]
>["json"]["source"];
export type PageSource = Exclude<QuestionSource, { type: "course" }>;

export async function draftQuestions(input: {
  workspaceId: string;
  courseId: string;
  source: QuestionSource;
  count: number;
  locale?: AiLocale;
}) {
  const { workspaceId, courseId, ...json } = input;
  return ok(
    await root().courses[":courseId"]["questions-draft"].$post({
      param: { workspaceId, courseId },
      json,
    }),
  );
}

export function streamCoursePage(
  input: {
    workspaceId: string;
    courseId: string;
    source: PageSource;
    focus?: string;
    locale?: AiLocale;
  },
  options: StreamOptions,
) {
  const { workspaceId, courseId, ...body } = input;
  return streamAiRoute(
    at(workspaceId, `courses/${encodeURIComponent(courseId)}/page-draft`),
    body,
    options,
  );
}

// --- Import files --------------------------------------------------------------

type Match = Root["imports"][":kind"]["match"]["$post"];
export type ImportKind = InferRequestType<Match>["param"]["kind"];
export type ImportMatch = InferResponseType<Match, 200>;
export type ImportSourceColumn =
  InferRequestType<Match>["json"]["columns"][number];

export async function matchImport(input: {
  workspaceId: string;
  kind: ImportKind;
  columns: ImportSourceColumn[];
}) {
  const { workspaceId, kind, columns } = input;
  return ok(
    await root().imports[":kind"].match.$post({
      param: { workspaceId, kind },
      json: { columns },
    }),
  );
}

// --- Help on a page --------------------------------------------------------------

export function streamPageHelp(
  input: {
    workspaceId: string;
    question: string;
    page?: string;
    locale?: AiLocale;
  },
  options: StreamOptions,
) {
  const { workspaceId, ...body } = input;
  return streamAiRoute(at(workspaceId, "page-help"), body, options);
}
