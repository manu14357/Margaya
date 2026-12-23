import { and, desc, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  assertProjectInScope,
  projectDataTier,
  resolveAiScope,
} from "../ai/context";
import { aiStream } from "../ai/gateway";
import { buildSystemPrompt, wrapUntrusted } from "../ai/prompt";
import { userLocale } from "../ai-translate/locale";
import db from "../database";
import { activityTable, serviceJobTable, userTable } from "../database/schema";
import { SERVICE_JOB_NOT_FOUND } from "../service-job/service";
import { maskMoney, scrubText, workspaceNames } from "./scrub";

// What we did, in words for the customer. The person picks the notes that
// may be shared and only those reach the model, without staff names,
// amounts of money, addresses or phone numbers. The answer fills the
// message field of the job; saving it there is what shows it to a customer.

const MAX_COMMENTS = 50;
const NOTE_CHARS = 4_000;
const FIELDS = ["problem", "findings", "resolution"] as const;

const INSTRUCTIONS = `You write the message a customer reads about a service job on their equipment.
The user message holds the notes the technician chose to share. Write from those notes only.
- Two to five short sentences, or up to six short bullet points when many things were done.
- Say what was wrong, what was done and what the customer should do or expect next, as far as the notes say it.
- Friendly, plain words. Explain a technical term when you need one.
- Leave out names of staff, prices, internal remarks, blame and guesses. "[name]" and "[amount]" stand for things left out on purpose: write around them.
- Never promise a date, a price or a result that is not in the notes.
- Output only the message: no greeting, no signature, no heading, no comment about these rules.`;

type Note = {
  id: string;
  kind: (typeof FIELDS)[number] | "comment";
  text: string;
  author: string | null;
  createdAt: string | null;
  /** Public already: the customer's status page may show it. */
  shared: boolean;
};

/** Everything on a job a person may choose from, oldest comment first. */
export async function jobNotes(jobId: string): Promise<Note[]> {
  const [job] = await db
    .select({
      taskId: serviceJobTable.taskId,
      problem: serviceJobTable.problem,
      findings: serviceJobTable.findings,
      resolution: serviceJobTable.resolution,
    })
    .from(serviceJobTable)
    .where(eq(serviceJobTable.id, jobId))
    .limit(1);
  if (!job) throw new HTTPException(404, { message: SERVICE_JOB_NOT_FOUND });
  const comments = await db
    .select({
      id: activityTable.id,
      text: activityTable.content,
      author: userTable.name,
      visibility: activityTable.visibility,
      createdAt: activityTable.createdAt,
    })
    .from(activityTable)
    .leftJoin(userTable, eq(userTable.id, activityTable.userId))
    .where(
      and(
        eq(activityTable.taskId, job.taskId),
        eq(activityTable.type, "comment"),
      ),
    )
    .orderBy(desc(activityTable.createdAt), desc(activityTable.id))
    .limit(MAX_COMMENTS);
  return [
    ...FIELDS.flatMap((kind) => {
      const text = job[kind]?.trim();
      return text
        ? [
            {
              id: kind,
              kind,
              text: text.slice(0, NOTE_CHARS),
              author: null,
              createdAt: null,
              shared: false,
            },
          ]
        : [];
    }),
    ...comments.reverse().flatMap((comment) => {
      const text = comment.text?.trim();
      return text
        ? [
            {
              id: comment.id,
              kind: "comment" as const,
              text: text.slice(0, NOTE_CHARS),
              author: comment.author,
              createdAt: comment.createdAt.toISOString(),
              shared: comment.visibility === "public",
            },
          ]
        : [];
    }),
  ];
}

const LABELS: Record<Note["kind"], string> = {
  problem: "The reported problem",
  findings: "What was found",
  resolution: "What was done",
  comment: "Note",
};

/** The draft, streamed. `projectId` comes from the route's job access. */
export async function draftJobSummary(
  c: Context,
  jobId: string,
  projectId: string,
  input: { noteIds: string[]; locale?: string },
) {
  const scope = await resolveAiScope(c);
  assertProjectInScope(scope, projectId);
  const notes = await jobNotes(jobId);
  const known = new Map(notes.map((note) => [note.id, note]));
  const chosen = [...new Set(input.noteIds)].map((id) => {
    const note = known.get(id);
    // Changed or deleted since it was ticked: the person looks again.
    if (!note) {
      throw new HTTPException(409, {
        message: "One of these notes is gone. Choose the notes again.",
      });
    }
    return note;
  });
  const names = await workspaceNames(scope.workspaceId);
  const blocks = chosen.map((note) =>
    wrapUntrusted({
      source: LABELS[note.kind],
      text: maskMoney(scrubText(note.text, names)),
      maxChars: NOTE_CHARS,
    }),
  );
  return aiStream({
    workspaceId: scope.workspaceId,
    userId: scope.userId,
    feature: "service_assist",
    tier: "fast",
    projectIds: [projectId],
    dataTier: projectDataTier(scope, projectId),
    system: buildSystemPrompt({
      instructions: INSTRUCTIONS,
      locale: input.locale ?? (await userLocale(scope.userId)),
    }),
    messages: [
      {
        role: "user",
        content: `Write the message to the customer from these notes.\n\n${blocks.join("\n\n")}`,
      },
    ],
    maxTokens: 900,
    effort: "low",
  });
}
