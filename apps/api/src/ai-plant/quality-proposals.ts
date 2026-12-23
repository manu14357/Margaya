import { HTTPException } from "hono/http-exception";
import type { inspectionPlanTable } from "../database/schema";
import {
  characteristicsOf,
  MAX_CHARACTERISTICS,
} from "../inspection-plan/service";

import { z } from "../openapi";
import { fmeaDetail } from "../risk/service";
import { askPlant, line, type PlantReader, prose } from "./ask";
import { numbersIn } from "./numbers";
import { qualityEvidence } from "./quality-evidence";
import { CONFIDENCE } from "./types";

// FMEA rows and inspection characteristics proposed from what is known about
// an item. Proposals only: the person takes them one by one, through the
// FMEA's own row form and the plan's own editor.

const FMEA_INSTRUCTIONS = `You help a quality engineer find failure modes for an FMEA.
From the evidence, propose failure modes that are not in the current rows yet, the ones past non-conformances point to first.
- "effect", "cause", "currentControls" and "recommendedAction" are null when the evidence gives no ground for them. A current control is only one the evidence says is in place.
- Never give severity, occurrence or detection scores: the team rates those.
- "basis" lists the ids of the blocks the row rests on (the source attributes). A row that comes only from general knowledge of the process has the operation or item as its basis and "confidence" low.
- At most 12 rows, each short and specific.`;

const fmeaAnswer = z.object({
  rows: z.array(
    z.object({
      failureMode: z.string(),
      effect: z.string().nullable(),
      cause: z.string().nullable(),
      currentControls: z.string().nullable(),
      recommendedAction: z.string().nullable(),
      basis: z.array(z.string()),
      confidence: z.enum(CONFIDENCE),
    }),
  ),
});

const sameText = (text: string) =>
  text
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The ids an answer names that were really sent. */
const known = (ids: ReadonlySet<string>, named: readonly string[]) => [
  ...new Set(named.map((id) => id.trim()).filter((id) => ids.has(id))),
];

const NOTHING =
  "There is nothing to propose from yet. Choose an item with a routing, past NCRs or a drawing first.";

export async function proposeFmeaRows(
  reader: PlantReader,
  fmea: Parameters<typeof fmeaDetail>[0],
  input: { locale?: string },
) {
  const detail = await fmeaDetail(fmea);
  const evidence = await qualityEvidence(
    reader,
    { itemId: fmea.itemId, operationId: fmea.operationId },
    { fmeaId: fmea.id },
  );
  if (evidence.length === 0) throw new HTTPException(409, { message: NOTHING });
  const { value, evidence: sent } = await askPlant(reader, {
    feature: "quality_assist",
    instructions: FMEA_INSTRUCTIONS,
    request: `Propose rows for this ${fmea.kind} FMEA.`,
    evidence: [
      {
        id: "current-rows",
        maxChars: 8_000,
        text: [
          `FMEA: ${fmea.title}`,
          ...detail.rows.map((row) => `- ${row.failureMode}`),
        ].join("\n"),
      },
      ...evidence,
    ],
    answer: fmeaAnswer,
    locale: input.locale,
    maxTokens: 5_000,
  });
  const ids = new Set(
    sent.map(({ id }) => id).filter((id) => id !== "current-rows"),
  );
  const taken = new Set(detail.rows.map((row) => sameText(row.failureMode)));
  return {
    rows: value.rows.slice(0, 12).flatMap((row) => {
      const failureMode = line(row.failureMode, 500);
      const basis = known(ids, row.basis);
      if (!failureMode || taken.has(sameText(failureMode))) return [];
      taken.add(sameText(failureMode));
      const field = (text: string | null) => prose(text, 1_000) || null;
      return [
        {
          failureMode,
          effect: field(row.effect),
          cause: field(row.cause),
          currentControls: field(row.currentControls),
          recommendedAction: field(row.recommendedAction),
          basis,
          confidence: basis.length ? row.confidence : ("low" as const),
        },
      ];
    }),
  };
}

const PLAN_INSTRUCTIONS = `You help a quality engineer write an inspection plan.
From the evidence, propose characteristics to check that are not in the plan yet: what the drawing calls out, what the routing's own checks and settings ask for, and what past non-conformances and FMEA rows say went wrong.
- "kind" is number for a reading, pass_fail for a yes or no check, choice for one of a list (with "choices" and the "acceptedChoices" that pass).
- "nominal", "lowerLimit", "upperLimit" and "unit" only when the evidence gives those exact values. Never work one out or guess it: null means a person fills it in.
- "method" and "gaugeKind" only when the evidence names them, else null.
- "critical" is true only when the evidence says a failure is critical or a safety matter.
- "basis" lists the ids of the blocks it rests on (the source attributes). "why" says in one short sentence why it is worth checking.
- At most 20.`;

const planAnswer = z.object({
  characteristics: z.array(
    z.object({
      name: z.string(),
      kind: z.enum(["number", "pass_fail", "choice"]),
      nominal: z.number().nullable(),
      lowerLimit: z.number().nullable(),
      upperLimit: z.number().nullable(),
      unit: z.string().nullable(),
      choices: z.array(z.string()),
      acceptedChoices: z.array(z.string()),
      method: z.string().nullable(),
      gaugeKind: z.string().nullable(),
      critical: z.boolean(),
      basis: z.array(z.string()),
      why: z.string(),
      confidence: z.enum(CONFIDENCE),
    }),
  ),
});

type RawCharacteristic = z.infer<typeof planAnswer>["characteristics"][number];

/** The proposal as the plan takes it: a number nobody gave is left empty. */
export function checkedCharacteristic(
  raw: RawCharacteristic,
  sources: { ids: ReadonlySet<string>; known: ReadonlySet<string> },
) {
  const name = line(raw.name, 200);
  if (!name) return null;
  let dropped = false;
  const value = (number: number | null) => {
    if (raw.kind !== "number" || number === null) return null;
    if (numbersIn(String(number)).every((text) => sources.known.has(text))) {
      return number;
    }
    dropped = true;
    return null;
  };
  const nominal = value(raw.nominal);
  let lowerLimit = value(raw.lowerLimit);
  let upperLimit = value(raw.upperLimit);
  if (lowerLimit !== null && upperLimit !== null && lowerLimit > upperLimit) {
    lowerLimit = null;
    upperLimit = null;
    dropped = true;
  }
  const choices =
    raw.kind === "choice"
      ? [
          ...new Set(raw.choices.flatMap((choice) => line(choice, 100) ?? [])),
        ].slice(0, 30)
      : [];
  // A list of one is a yes or no check.
  const kind =
    raw.kind === "choice" && choices.length < 2 ? "pass_fail" : raw.kind;
  const basis = known(sources.ids, raw.basis);
  return {
    name,
    kind,
    nominal,
    lowerLimit,
    upperLimit,
    unit: kind === "number" ? line(raw.unit, 40) : null,
    choices: kind === "choice" ? choices : [],
    acceptedChoices:
      kind === "choice"
        ? choices.filter((choice) =>
            raw.acceptedChoices.some((accepted) => accepted.trim() === choice),
          )
        : [],
    method: line(raw.method, 500),
    gaugeKind: line(raw.gaugeKind, 100),
    critical: raw.critical,
    why: line(raw.why, 300),
    basis,
    /** A value was given that no source holds, and was left out. */
    valueLeftOut: dropped,
    confidence:
      basis.length === 0 || dropped ? ("low" as const) : raw.confidence,
  };
}

export async function proposeCharacteristics(
  reader: PlantReader,
  plan: typeof inspectionPlanTable.$inferSelect,
  input: { locale?: string; current?: string[] },
) {
  if (plan.status !== "draft") {
    throw new HTTPException(409, {
      message:
        "Only a draft of the plan can change. Make a new revision first.",
    });
  }
  const evidence = await qualityEvidence(
    reader,
    { itemId: plan.itemId, operationId: plan.operationId },
    { familyId: plan.familyId },
  );
  if (evidence.length === 0) throw new HTTPException(409, { message: NOTHING });
  const saved = await characteristicsOf([plan.id]);
  // The editor may hold rows that are not saved yet.
  const names = [
    ...new Set([...saved.map((row) => row.name), ...(input.current ?? [])]),
  ];
  const { value, evidence: sent } = await askPlant(reader, {
    feature: "quality_assist",
    instructions: PLAN_INSTRUCTIONS,
    request: `Propose characteristics for this inspection plan (${plan.usage}).`,
    evidence: [
      {
        id: "current-plan",
        maxChars: 6_000,
        text: [`Plan: ${plan.name}`, ...names.map((name) => `- ${name}`)].join(
          "\n",
        ),
      },
      ...evidence,
    ],
    answer: planAnswer,
    locale: input.locale,
    maxTokens: 6_000,
  });
  const given = sent.filter(({ id }) => id !== "current-plan");
  const sources = {
    ids: new Set(given.map(({ id }) => id)),
    known: new Set(given.flatMap(({ text }) => numbersIn(text))),
  };
  const taken = new Set(names.map(sameText));
  const room = Math.max(0, MAX_CHARACTERISTICS - names.length);
  return {
    characteristics: value.characteristics
      .slice(0, 20)
      .flatMap((raw) => {
        const checked = checkedCharacteristic(raw, sources);
        if (!checked || taken.has(sameText(checked.name))) return [];
        taken.add(sameText(checked.name));
        return [checked];
      })
      .slice(0, room),
  };
}
