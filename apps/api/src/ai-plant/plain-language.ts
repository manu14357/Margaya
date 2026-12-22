import { HTTPException } from "hono/http-exception";
import db from "../database";
import { z } from "../openapi";
import { MAX_CONTENT, MAX_TITLE } from "../work-instruction/types";
import {
  loadInstruction,
  loadSteps,
  loadVersion,
  NOT_A_DRAFT,
} from "../work-instruction/versions";
import { askPlant, line, type PlantReader, prose } from "./ask";
import { sameLinks, sameNumbers } from "./numbers";

// A draft's steps in plainer words, as suggestions the person takes one by
// one through the step's own route. The language stays the instruction's.

const INSTRUCTIONS = `You rewrite work instructions in plain language for people on a shop floor.
- Write in the language of each step, whatever language you would answer in otherwise.
- Short sentences, one action each, everyday words, the active voice. Keep technical names people use for tools, parts and settings.
- Never change, add or drop a number, unit, tolerance, warning, tool, part, link or condition. Keep the order and the Markdown.
- Return only the steps that get clearer, each with the id it was given. Leave out steps that are already plain.`;

const answer = z.object({
  steps: z.array(
    z.object({ id: z.string(), title: z.string(), content: z.string() }),
  ),
});

/** More than this is done in a second go. */
const MAX_CHARS = 24_000;

export async function rewritePlainly(
  reader: PlantReader,
  input: { instructionId: string; versionId: string },
) {
  const instruction = await loadInstruction(
    db,
    reader.workspaceId,
    input.instructionId,
  );
  const version = await loadVersion(db, instruction, input.versionId);
  if (version.status !== "draft") {
    throw new HTTPException(409, { message: NOT_A_DRAFT });
  }
  const steps = await loadSteps(db, version.id);
  let used = 0;
  const sent = steps.filter((step) => {
    used += step.title.length + step.content.length;
    return used <= MAX_CHARS;
  });
  if (sent.length === 0) {
    throw new HTTPException(409, { message: "There is no text to rewrite" });
  }
  const { value } = await askPlant(reader, {
    feature: "production_assist",
    instructions: INSTRUCTIONS,
    request: "Rewrite these steps in plain language.",
    evidence: sent.map((step) => ({
      id: step.id,
      text: `${step.title}\n\n${step.content}`,
      maxChars: MAX_CONTENT + MAX_TITLE + 10,
    })),
    answer,
    maxTokens: 16_000,
  });
  const byId = new Map(value.steps.map((step) => [step.id, step]));
  return {
    steps: sent.flatMap((step) => {
      const next = byId.get(step.id);
      const title = line(next?.title, MAX_TITLE);
      if (!next || !title) return [];
      const content = prose(next.content, MAX_CONTENT);
      const before = `${step.title}\n${step.content}`;
      const after = `${title}\n${content}`;
      if (before.trim() === after.trim()) return [];
      // A step that lost all its text or a link is not a rewrite.
      if (step.content.trim() && !content) return [];
      if (!sameLinks(before, after)) return [];
      return [
        {
          id: step.id,
          title,
          content,
          before: { title: step.title, content: step.content },
          numbersChanged: !sameNumbers(before, after),
        },
      ];
    }),
    checked: sent.length,
    total: steps.length,
  };
}
