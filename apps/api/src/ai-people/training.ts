import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  assertProjectInScope,
  loadPageContext,
  projectDataTier,
  resolveAiScope,
} from "../ai/context";
import { aiCompleteJson, aiStream } from "../ai/gateway";
import { buildSystemPrompt, wrapUntrusted } from "../ai/prompt";
import type { DataTier } from "../ai/types";
import { readDocumentText } from "../ai-extract/document-text";
import { userLocale } from "../ai-translate/locale";
import { viewerOf } from "../controlled-document";
import { bodyPage } from "../controlled-document/body";
import {
  DOCUMENT_NOT_FOUND,
  effectiveOf,
  findDocument,
  revisionText,
} from "../controlled-document/service";
import { CONTROLLED_DOCUMENT_RECORD_TYPE } from "../controlled-document/types";
import db from "../database";
import { recordAttachmentTable } from "../database/schema";
import { z } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { storageReadError } from "../storage/read-errors";
import { getPrivateObject } from "../storage/s3";
import { courseQuestions, loadCourse } from "../training/courses";
import { questionProblem } from "../training/grading";
import {
  MAX_OPTION_TEXT,
  MAX_OPTIONS,
  MAX_PROMPT,
  MAX_QUESTIONS,
} from "../training/types";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { answerJsonSchema, readAnswer } from "./answer";

// First versions for a course: a page written from a controlled document or
// another page, and quiz questions from the text. Both are proposals. The
// trainer approves every question in the editor and saves the quiz and the
// page through their ordinary routes; nothing is stored here.

/** Text one draft reads. The rest is left out and the answer says so. */
const MAX_SOURCE_CHARS = 40_000;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILE_PAGES = 30;

export type DraftSource =
  | { type: "course" }
  | { type: "page"; pageId: string }
  | { type: "document"; documentId: string };

type SourceText = {
  title: string;
  text: string;
  projectId: string | null;
  dataTier: DataTier;
  truncated: boolean;
};

type Scope = Awaited<ReturnType<typeof resolveAiScope>>;

async function pageText(
  c: Context,
  scope: Scope,
  pageId: string,
): Promise<SourceText> {
  // The learners' view of a page: not deleted, not in a project hidden from
  // the caller. The AI scope then says whether a model may read it.
  const page = await bodyPage(db, scope.workspaceId, pageId, {
    userId: scope.userId,
    hiddenProjectIds: await requestHiddenProjectIds(c),
  });
  if (!page) throw new HTTPException(404, { message: "Page not found" });
  const { dataTier } = await loadPageContext(scope, pageId, { maxChars: 1 });
  return {
    title: page.title || "Untitled",
    text: page.markdown,
    projectId: page.projectId,
    dataTier,
    truncated: false,
  };
}

async function fileText(fileId: string, documentId: string) {
  const [file] = await db
    .select({
      objectKey: recordAttachmentTable.objectKey,
      size: recordAttachmentTable.size,
    })
    .from(recordAttachmentTable)
    .where(
      and(
        eq(recordAttachmentTable.id, fileId),
        eq(recordAttachmentTable.recordType, CONTROLLED_DOCUMENT_RECORD_TYPE),
        eq(recordAttachmentTable.recordId, documentId),
      ),
    )
    .limit(1);
  if (!file) throw new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
  if (file.size > MAX_FILE_BYTES) {
    throw new HTTPException(413, { message: "The file is too large to read" });
  }
  const chunks: Uint8Array[] = [];
  try {
    const { body } = await getPrivateObject(file.objectKey);
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      chunks.push(chunk);
    }
  } catch (error) {
    throw storageReadError(error, DOCUMENT_NOT_FOUND);
  }
  const content = await readDocumentText(Buffer.concat(chunks), {
    maxPages: MAX_FILE_PAGES,
    images: "never",
  });
  return {
    text: content.pages
      .map((page) => page.lines.map((line) => line.text).join("\n"))
      .join("\n\n"),
    truncated: content.truncated || content.pageCount > content.pages.length,
  };
}

/** The approved text of a controlled document, as the caller may read it. */
async function documentText(
  c: Context,
  scope: Scope,
  documentId: string,
): Promise<SourceText> {
  const notFound = () =>
    new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
  if (
    !(await isWorkspaceAppEnabled(scope.workspaceId, "quality")) ||
    !(await hasWorkspacePermission(c, { controlled_document: ["read"] }))
  ) {
    throw notFound();
  }
  const document = await findDocument(documentId);
  if (!document || document.workspaceId !== scope.workspaceId) throw notFound();
  const revision = await effectiveOf(document.id);
  if (!revision) {
    throw new HTTPException(422, {
      message: "This document has no revision in force yet",
    });
  }
  const title = `${document.number} ${document.title}`;
  if (revision.bodyFileId) {
    const { text, truncated } = await fileText(
      revision.bodyFileId,
      document.id,
    );
    return { title, text, projectId: null, dataTier: "private", truncated };
  }
  const { markdown } = await revisionText(
    document,
    revision.id,
    await viewerOf(c),
    { inForceOnly: true },
  );
  if (revision.bodyProjectId) {
    assertProjectInScope(scope, revision.bodyProjectId);
  }
  return {
    title,
    text: markdown,
    projectId: revision.bodyProjectId,
    // A copy whose restricted project is gone stays as closed as it was.
    dataTier: revision.bodyProjectId
      ? projectDataTier(scope, revision.bodyProjectId)
      : revision.bodyRestricted
        ? "restricted"
        : "private",
    truncated: false,
  };
}

async function sourceTexts(
  c: Context,
  scope: Scope,
  source: DraftSource,
  pageIds: readonly string[],
): Promise<SourceText[]> {
  if (source.type === "page") return [await pageText(c, scope, source.pageId)];
  if (source.type === "document") {
    return [await documentText(c, scope, source.documentId)];
  }
  const texts: SourceText[] = [];
  for (const id of pageIds) {
    try {
      texts.push(await pageText(c, scope, id));
    } catch (error) {
      // A page that is gone or hidden is missing on the course too.
      if (!(error instanceof HTTPException) || error.status !== 404) {
        throw error;
      }
    }
  }
  return texts;
}

/** The sources within the limit, and whether something was left out. */
function withinLimit(texts: readonly SourceText[]) {
  let room = MAX_SOURCE_CHARS;
  let truncated = false;
  const used = texts.flatMap((one) => {
    const text = one.text.trim();
    if (!text) return [];
    if (room <= 0) {
      truncated = true;
      return [];
    }
    if (one.truncated || text.length > room) truncated = true;
    const kept = text.slice(0, room);
    room -= kept.length;
    return [{ ...one, text: kept }];
  });
  if (used.length === 0) {
    throw new HTTPException(422, {
      message: "There is no text to work from",
    });
  }
  return { used, truncated };
}

const blocksOf = (used: readonly SourceText[]) =>
  used
    .map((one, index) =>
      wrapUntrusted({
        source: `S${index + 1}: ${one.title}`,
        text: one.text,
        maxChars: MAX_SOURCE_CHARS,
      }),
    )
    .join("\n\n");

const tierOf = (used: readonly SourceText[]): DataTier =>
  used.some((one) => one.dataTier === "restricted") ? "restricted" : "private";

const projectsOf = (used: readonly SourceText[]) => [
  ...new Set(used.flatMap((one) => (one.projectId ? [one.projectId] : []))),
];

// --- Quiz questions ----------------------------------------------------------

const QUESTION_INSTRUCTIONS = `You write draft questions for a short quiz that checks whether people understood a work instruction or procedure. A trainer reviews every question before anybody sees it.
- Ask only what the text itself answers. Prefer what matters for safety, quality and doing the step right over trivia such as document numbers.
- "kind": "single" (exactly one right option), "multiple" (one or more right options) or "true_false" (no options).
- Single and multiple: three or four options of similar length. Wrong options must be plausible and clearly wrong by the text. Never "all of the above".
- "right": the indexes of the right options, from 0. For true_false: [0] when the statement is true, [1] when it is false, and "options" is [].
- "quote": the exact words of the text that prove the answer, copied character by character, at most 200 characters.
- "source": the text's reference (S1, S2, …).
- "sure": false when the text only suggests the answer.
- Each question stands on its own, is one or two short sentences, and asks one thing. No trick questions, no question the list of existing questions already asks.
- Write fewer questions when the text does not carry more.`;

const questionsSchema = z.object({
  questions: z.array(
    z.object({
      kind: z.enum(["single", "multiple", "true_false"]),
      prompt: z.string(),
      options: z.array(z.string()),
      right: z.array(z.number().int()),
      quote: z.string(),
      source: z.string(),
      sure: z.boolean(),
    }),
  ),
});
const QUESTIONS_JSON = answerJsonSchema(questionsSchema);

export type QuestionDraft = {
  kind: "single" | "multiple" | "true_false";
  prompt: string;
  options: { id: string; text: string }[];
  correct: string[];
  /** The words of the source that prove the answer; null: not found there. */
  quote: string | null;
  sourceTitle: string | null;
  sure: boolean;
};

/** Text compared without case, spacing, Markdown marks or typographic quotes. */
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[“”„«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[*_`#>|\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const line = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Pure: the model's questions as the quiz editor takes them. A question the
 * quiz could not save is dropped; one whose quote is not in the source is
 * kept without it and marked unsure. `shuffle` moves the right option from
 * where models like to put it.
 */
export function resolveQuestions(
  value: unknown,
  input: {
    sources: readonly { title: string; text: string }[];
    existing: readonly string[];
    count: number;
    shuffle?: <T>(list: T[]) => T[];
  },
): QuestionDraft[] {
  const answer = readAnswer(questionsSchema, value);
  const shuffle = input.shuffle ?? shuffled;
  const seen = new Set(input.existing.map(plain));
  const texts = input.sources.map((source) => plain(source.text));
  const drafts: QuestionDraft[] = [];
  for (const one of answer.questions) {
    if (drafts.length >= input.count) break;
    const prompt = line(one.prompt).slice(0, MAX_PROMPT);
    if (!prompt || seen.has(plain(prompt))) continue;
    const right = new Set(one.right);
    let options: { id: string; text: string }[] = [];
    let correct: string[];
    if (one.kind === "true_false") {
      correct = right.size === 1 ? [right.has(0) ? "true" : "false"] : [];
    } else {
      const listed = one.options.slice(0, MAX_OPTIONS).map((text, index) => ({
        text: line(text).slice(0, MAX_OPTION_TEXT),
        right: right.has(index),
      }));
      // Two options that read the same can't be told apart by a learner.
      if (new Set(listed.map((o) => plain(o.text))).size !== listed.length) {
        continue;
      }
      if ([...right].some((index) => index < 0 || index >= listed.length)) {
        continue;
      }
      const mixed = shuffle(listed).map((option, index) => ({
        ...option,
        id: `o${index + 1}`,
      }));
      options = mixed.map(({ id, text }) => ({ id, text }));
      correct = mixed.flatMap((option) => (option.right ? [option.id] : []));
    }
    if (questionProblem({ kind: one.kind, options, correct })) continue;
    const quote = line(one.quote).slice(0, 300);
    const named = Number(/^S(\d+)$/i.exec(one.source.trim())?.[1] ?? 0) - 1;
    const needle = plain(quote);
    const at =
      needle.length < 8
        ? -1
        : texts[named]?.includes(needle)
          ? named
          : texts.findIndex((text) => text.includes(needle));
    seen.add(plain(prompt));
    drafts.push({
      kind: one.kind,
      prompt,
      options,
      correct,
      quote: at >= 0 ? quote : null,
      sourceTitle: at >= 0 ? (input.sources[at]?.title ?? null) : null,
      sure: one.sure && at >= 0,
    });
  }
  return drafts;
}

function shuffled<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export async function draftQuestions(
  c: Context,
  courseId: string,
  input: { source: DraftSource; count: number; locale?: string },
) {
  const workspaceId = c.get("workspaceId") as string;
  const course = await loadCourse(db, workspaceId, courseId);
  const existing = await courseQuestions(db, course.id, false);
  if (existing.length >= MAX_QUESTIONS) {
    throw new HTTPException(422, {
      message: `A quiz has at most ${MAX_QUESTIONS} questions`,
    });
  }
  const scope = await resolveAiScope(c);
  const { used, truncated } = withinLimit(
    await sourceTexts(c, scope, input.source, course.pageIds),
  );
  const count = Math.min(input.count, MAX_QUESTIONS - existing.length);
  const asked = existing.map((question) => question.prompt.slice(0, 200));
  const { value } = await aiCompleteJson<unknown>({
    workspaceId,
    userId: scope.userId,
    feature: "training_assist",
    tier: "balanced",
    projectIds: projectsOf(used),
    dataTier: tierOf(used),
    system: buildSystemPrompt({
      instructions: QUESTION_INSTRUCTIONS,
      locale: input.locale ?? (await userLocale(scope.userId)),
      extra: ["Write the questions in the language of the texts."],
    }),
    messages: [
      {
        role: "user",
        content: [
          `Write up to ${count} questions from the texts below.`,
          asked.length > 0
            ? wrapUntrusted({
                source: "existing questions",
                text: asked.join("\n"),
                maxChars: 6_000,
              })
            : "",
          blocksOf(used),
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
    jsonSchema: QUESTIONS_JSON,
    maxTokens: 600 + count * 350,
    effort: "low",
  });
  return {
    questions: resolveQuestions(value, {
      sources: used,
      existing: existing.map((question) => question.prompt),
      count,
    }),
    sources: used.map((one) => one.title),
    truncated,
  };
}

// --- A course page -------------------------------------------------------------

const PAGE_INSTRUCTIONS = `You turn a work document into a page people read in a training course. A trainer reviews it before it is used.
- Keep every fact, limit, number, unit and safety warning exactly as the text says it. Add none.
- Teach: start with why it matters in one or two sentences, then the steps or rules in order, then what to do when something goes wrong, as far as the text covers these.
- Short sentences and plain words. Headings (##), numbered steps and bullet lists. Put warnings in bold.
- Leave out revision history, sign-off tables, distribution lists and other administration.
- Start with the title as a first-level heading (# …). Output only the page.`;

export async function draftCoursePage(
  c: Context,
  courseId: string,
  input: {
    source: Exclude<DraftSource, { type: "course" }>;
    focus?: string;
    locale?: string;
  },
) {
  const workspaceId = c.get("workspaceId") as string;
  await loadCourse(db, workspaceId, courseId);
  const scope = await resolveAiScope(c);
  const { used, truncated } = withinLimit(
    await sourceTexts(c, scope, input.source, []),
  );
  const focus = input.focus?.trim();
  const stream = await aiStream({
    workspaceId,
    userId: scope.userId,
    feature: "training_assist",
    tier: "balanced",
    projectIds: projectsOf(used),
    dataTier: tierOf(used),
    system: buildSystemPrompt({
      instructions: PAGE_INSTRUCTIONS,
      locale: input.locale ?? (await userLocale(scope.userId)),
      extra: ["Write the page in the language of the text."],
    }),
    messages: [
      {
        role: "user",
        content: `Write the course page from the text below.${focus ? `\nThe trainer asks: ${focus}` : ""}\n\n${blocksOf(used)}`,
      },
    ],
    maxTokens: 6_000,
  });
  return { stream, sources: used.map((one) => one.title), truncated };
}
