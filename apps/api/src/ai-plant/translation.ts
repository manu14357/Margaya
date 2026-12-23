import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { AiError } from "../ai/errors";
import { languageName } from "../ai/prompt";
import { translationMaxTokens } from "../ai-translate/budget";
import { baseLanguage, userLocale } from "../ai-translate/locale";
import { contentHash, isSameLanguage } from "../ai-translate/translate";
import db from "../database";
import { aiTranslationTable } from "../database/schema";
import { z } from "../openapi";
import { MAX_CONTENT, MAX_TITLE } from "../work-instruction/types";
import {
  loadInstruction,
  loadSteps,
  loadVersion,
} from "../work-instruction/versions";
import { askPlant, line, type PlantReader, prose } from "./ask";
import { sameNumbers } from "./numbers";

// A work instruction in the reader's language, on request. The original is
// what was published and signed, so the web always says the text is a
// translation and shows the original on a tap. Kept per version and
// language with a hash of the source, as for comments and pages. A step
// whose numbers differ from the original's says so.

const INSTRUCTIONS = `You translate work instructions for people on a shop floor.
Translate every step into the target language named in the request, each with the id it was given.
- Keep numbers, units, tolerances, part numbers, codes, links, code and the Markdown structure exactly as they are.
- Use the words people on a shop floor use. Add nothing, leave nothing out, explain nothing.
- "checkLabel" is the question the person answers; null stays null.
- Text that is already in the target language stays unchanged.
- Report the language of the original as an ISO 639-1 code, or "und" when you can't tell.`;

const answer = z.object({
  sourceLanguage: z.string(),
  steps: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      content: z.string(),
      checkLabel: z.string().nullable(),
    }),
  ),
});

const stored = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    content: z.string(),
    checkLabel: z.string().nullable(),
    numbersChanged: z.boolean(),
  }),
);

const MAX_CHARS = 40_000;

export async function translateInstruction(
  reader: PlantReader,
  input: { instructionId: string; versionId: string; targetLocale?: string },
) {
  const instruction = await loadInstruction(
    db,
    reader.workspaceId,
    input.instructionId,
  );
  const version = await loadVersion(db, instruction, input.versionId);
  // A draft reads as missing to people who don't write instructions.
  if (
    version.status === "draft" &&
    !reader.can({ work_instruction: ["manage"] })
  ) {
    throw new HTTPException(404, { message: "Version not found" });
  }
  const steps = (await loadSteps(db, version.id)).map((step) => ({
    id: step.id,
    title: step.title,
    content: step.content,
    checkLabel: step.checkLabel,
  }));
  if (steps.length === 0) {
    throw new HTTPException(409, { message: "There is nothing to translate" });
  }
  const source = JSON.stringify(steps);
  if (source.length > MAX_CHARS) {
    throw new HTTPException(409, {
      message: "This work instruction is too long to translate in one go",
    });
  }
  const targetLocale = input.targetLocale ?? (await userLocale(reader.userId));
  const hash = contentHash(source);
  const reply = (
    sourceLanguage: string | null,
    translated: z.infer<typeof stored>,
    cached: boolean,
  ) => {
    const same = isSameLanguage(sourceLanguage, targetLocale);
    return {
      status: same ? ("same_language" as const) : ("translated" as const),
      targetLocale,
      sourceLanguage,
      steps: same ? [] : translated,
      cached,
    };
  };

  const [kept] = await db
    .select()
    .from(aiTranslationTable)
    .where(
      and(
        eq(aiTranslationTable.workInstructionVersionId, version.id),
        eq(aiTranslationTable.targetLocale, targetLocale),
      ),
    )
    .limit(1);
  if (kept?.contentHash === hash) {
    const read = stored.safeParse(JSON.parse(kept.text));
    if (read.success) return reply(kept.sourceLanguage, read.data, true);
  }

  const { value } = await askPlant(reader, {
    feature: "translate",
    tier: "fast",
    instructions: INSTRUCTIONS,
    request: `Target language: ${languageName(targetLocale)} (${targetLocale}).`,
    evidence: steps.map((step) => ({
      id: step.id,
      text: [
        `Title: ${step.title}`,
        `Text:\n${step.content}`,
        `Check label: ${step.checkLabel ?? "null"}`,
      ].join("\n"),
      maxChars: MAX_CONTENT + 1_000,
    })),
    answer,
    locale: targetLocale,
    maxTokens: translationMaxTokens(source.length, targetLocale),
  });
  const byId = new Map(value.steps.map((step) => [step.id, step]));
  const translated = steps.flatMap((step) => {
    const next = byId.get(step.id);
    const title = line(next?.title, MAX_TITLE);
    if (!next || !title) return [];
    const content = prose(next.content, MAX_CONTENT);
    if (step.content.trim() && !content) return [];
    const checkLabel = step.checkLabel
      ? (line(next.checkLabel, MAX_TITLE) ?? step.checkLabel)
      : null;
    return [
      {
        id: step.id,
        title,
        content,
        checkLabel,
        numbersChanged: !sameNumbers(
          `${step.title}\n${step.content}\n${step.checkLabel ?? ""}`,
          `${title}\n${content}\n${checkLabel ?? ""}`,
        ),
      },
    ];
  });
  // A step left out would read as if the work had one step less.
  if (translated.length !== steps.length) {
    throw new AiError(
      "AI_PROVIDER_ERROR",
      "The AI model did not translate every step",
    );
  }
  const code = baseLanguage(value.sourceLanguage.trim());
  const sourceLanguage =
    /^[a-z]{2,3}$/.test(code) && code !== "und" ? code : null;
  const row = {
    workspaceId: reader.workspaceId,
    targetLocale,
    contentHash: hash,
    sourceLanguage,
    text: JSON.stringify(translated),
    createdAt: new Date(),
  };
  await db
    .insert(aiTranslationTable)
    .values({ ...row, workInstructionVersionId: version.id })
    .onConflictDoUpdate({
      target: [
        aiTranslationTable.workInstructionVersionId,
        aiTranslationTable.targetLocale,
      ],
      set: row,
    });
  return reply(sourceLanguage, translated, false);
}
