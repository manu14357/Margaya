import { isDecimalString } from "@margaya/apps";
import { HTTPException } from "hono/http-exception";
import { prepareCaptureImages } from "../ai-capture/images";
import db from "../database";
import { z } from "../openapi";
import {
  MAX_CONTENT,
  MAX_DESCRIPTION,
  MAX_NAME,
  MAX_OPTIONS,
  MAX_STEPS,
  MAX_TITLE,
} from "../work-instruction/types";
import {
  loadInstruction,
  loadSteps,
  loadVersion,
  stepCheckOf,
} from "../work-instruction/versions";
import {
  askPlant,
  citedIds,
  type Evidence,
  factLines,
  line,
  type PlantReader,
  prose,
} from "./ask";
import { numbersIn, unknownNumbers } from "./numbers";
import { itemEvidence, ownerOfOperation } from "./routing";
import { CONFIDENCE } from "./types";

// A work instruction drafted from an item's routing, pasted text or photos.
// Nothing is saved here: the person checks the steps, and the ones they keep
// go into a draft revision through the work instruction's own routes.

const INSTRUCTIONS = `You draft work instructions for people on a shop floor.
From the evidence, write short steps in the order the work is done.
- One action per step. "title" says it in a few words; "content" says how, in plain Markdown sentences, with the safety note first when the evidence gives one.
- Use only what the evidence says. Never invent a dimension, torque, temperature, time, tool, material or safety rule. Whatever a good instruction needs and the evidence does not say goes into "gaps", one short sentence each.
- Give a step a check only when the evidence calls for one: pass_fail, number (with "min", "max" and "unit" from the evidence), text, photo or list (with "options"). Otherwise "checkKind" is null.
- "source" is the id of the one block the step comes from (the source attribute, such as operation:2), or photo:N for the Nth image.
- "photo" is the number of the image that shows the step, or null.
- "confidence" is low when you had to guess the order or the wording leaves a doubt.
- When current steps are given, write only steps that are missing there.`;

const answer = z.object({
  name: z.string(),
  description: z.string(),
  steps: z.array(
    z.object({
      title: z.string(),
      content: z.string(),
      checkKind: z
        .enum(["pass_fail", "number", "text", "photo", "list"])
        .nullable(),
      checkLabel: z.string().nullable(),
      min: z.string().nullable(),
      max: z.string().nullable(),
      unit: z.string().nullable(),
      options: z.array(z.string()),
      source: z.string(),
      photo: z.number().nullable(),
      confidence: z.enum(CONFIDENCE),
    }),
  ),
  gaps: z.array(z.string()),
});

type RawStep = z.infer<typeof answer>["steps"][number];

/** A limit only when it is a number the sources hold. */
const knownLimit = (value: string | null, known: ReadonlySet<string>) => {
  const text = value?.trim().replace(",", ".") ?? "";
  if (!text || !isDecimalString(text)) return null;
  return numbersIn(text).every((number) => known.has(number)) ? text : null;
};

/** The step as the form takes it, with what is doubtful marked. */
export function checkedStep(
  step: RawStep,
  sources: { ids: ReadonlySet<string>; known: ReadonlySet<string> },
  photos: number,
) {
  const title = line(step.title, MAX_TITLE);
  if (!title) return null;
  const content = prose(step.content, MAX_CONTENT);
  const photo =
    step.photo !== null &&
    Number.isInteger(step.photo) &&
    step.photo >= 1 &&
    step.photo <= photos
      ? step.photo
      : null;
  const cited = /^photo:(\d+)$/.exec(step.source.trim());
  const source =
    cited && Number(cited[1]) >= 1 && Number(cited[1]) <= photos
      ? step.source.trim()
      : (citedIds(sources.ids, [step.source])[0] ?? null);
  // What a photo shows can't be checked against text, so a person looks.
  const fromPhoto = Boolean(source?.startsWith("photo:"));
  const min = fromPhoto ? step.min : knownLimit(step.min, sources.known);
  const max = fromPhoto ? step.max : knownLimit(step.max, sources.known);
  const limits =
    min !== null && max !== null && Number(min) > Number(max)
      ? { min: null, max: null }
      : { min: numeric(min), max: numeric(max) };
  const options = [
    ...new Set(step.options.flatMap((option) => line(option, 200) ?? [])),
  ].slice(0, MAX_OPTIONS);
  const checkKind =
    step.checkKind === "list" && options.length < 2 ? "text" : step.checkKind;
  const unknown = unknownNumbers(
    [title, content, step.min, step.max].join(" "),
    sources.known,
  );
  return {
    title,
    content,
    checkKind,
    checkLabel: checkKind ? line(step.checkLabel, MAX_TITLE) : null,
    min: checkKind === "number" ? limits.min : null,
    max: checkKind === "number" ? limits.max : null,
    unit: checkKind === "number" ? line(step.unit, 30) : null,
    options: checkKind === "list" ? options : [],
    source,
    photo,
    unknownNumbers: unknown,
    confidence:
      !source || (unknown.length > 0 && !fromPhoto)
        ? ("low" as const)
        : fromPhoto && step.confidence === "high"
          ? ("medium" as const)
          : step.confidence,
  };
}

const numeric = (value: string | null) => {
  const text = value?.trim().replace(",", ".") ?? "";
  return text && isDecimalString(text) ? text : null;
};

export async function draftInstruction(
  reader: PlantReader,
  input: {
    itemId?: string;
    operationId?: string;
    text?: string;
    images: { mediaType: string; data: string }[];
    draft?: { instructionId: string; versionId: string };
    locale?: string;
  },
) {
  const evidence: Evidence[] = [];
  const operation = input.operationId
    ? {
        id: input.operationId,
        ...(await ownerOfOperation(reader.workspaceId, input.operationId)),
      }
    : undefined;
  const itemId = operation?.itemId ?? input.itemId;
  if (itemId) {
    if (!reader.can({ item: ["read"] })) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    if (operation && !reader.can({ item_method: ["read"] })) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    const found = await itemEvidence(reader.workspaceId, itemId, {
      routing: reader.can({ item_method: ["read"] }),
      operation,
    });
    evidence.push(...found.evidence);
    if (!input.text?.trim() && !input.images.length && !found.operations) {
      throw new HTTPException(409, {
        message:
          "This item has no routing to draft from. Add text or photos instead.",
      });
    }
  }
  if (input.text?.trim()) {
    evidence.push({ id: "text", text: input.text, maxChars: 20_000 });
  }
  if (input.draft) {
    const instruction = await loadInstruction(
      db,
      reader.workspaceId,
      input.draft.instructionId,
    );
    const version = await loadVersion(db, instruction, input.draft.versionId);
    const steps = await loadSteps(db, version.id);
    evidence.push({
      id: "current-steps",
      text: steps
        .map((step, index) => {
          const check = stepCheckOf(step);
          return `${index + 1}. ${factLines({ Title: step.title, Text: step.content, Check: check.checkLabel })}`;
        })
        .join("\n"),
      maxChars: 12_000,
    });
  }
  const images = prepareCaptureImages(input.images);
  const sent = await askPlant(reader, {
    feature: "production_assist",
    instructions: INSTRUCTIONS,
    request: [
      input.draft
        ? "Draft the steps that are missing in the work instruction."
        : "Draft a work instruction.",
      images.length
        ? `${images.length} photo${images.length === 1 ? "" : "s"} attached, numbered from 1 in the order given.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    evidence,
    images,
    answer,
    locale: input.locale,
    maxTokens: 12_000,
  });
  const given = sent.evidence.filter(({ id }) => id !== "current-steps");
  const sources = {
    ids: new Set(given.map(({ id }) => id)),
    known: new Set(given.flatMap(({ text }) => numbersIn(text))),
  };
  return {
    name: line(sent.value.name, MAX_NAME) ?? "",
    description: prose(sent.value.description, MAX_DESCRIPTION),
    itemId: itemId ?? null,
    steps: sent.value.steps
      .slice(0, MAX_STEPS)
      .flatMap((step) => checkedStep(step, sources, images.length) ?? []),
    gaps: sent.value.gaps.slice(0, 20).flatMap((gap) => line(gap, 300) ?? []),
    sources: given.map(({ id, text }) => ({
      id,
      label: line(text.split("\n")[0], 200) ?? id,
    })),
  };
}
