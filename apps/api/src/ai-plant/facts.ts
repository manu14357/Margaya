import type { AiFeature } from "../ai/features";
import { z } from "../openapi";
import { askPlant, type Evidence, line, type PlantReader } from "./ask";
import { numbersIn, unknownNumbers } from "./numbers";
import type { FactKey, FactRecordType } from "./types";

// Figures and records worked out by code, and a model's wording of them.
// Both go to the person: the facts are listed beside the text, and every
// sentence names the facts it rests on. A sentence that names none is left
// out; one with a number no fact holds is marked.

export type FactInput = {
  key: FactKey;
  values: Record<string, string | number | null>;
  record?: { type: FactRecordType; id: string; label: string } | null;
  projectId?: string | null;
  /** The same fact in English, for the model. */
  text: string;
};

export type Fact = FactInput & { id: string };

export const numberFacts = (facts: readonly FactInput[]): Fact[] =>
  facts.map((fact, index) => ({ ...fact, id: String(index + 1) }));

const RULES = `Each block is one fact, worked out by the system; its source attribute is fact:N.
- Work only from these facts. Never add a cause, number, date or event they do not hold, and never calculate new figures.
- Two things near each other in time are not cause and effect: say "around the same time", not "because".
- Every point lists in "facts" the numbers N of the facts it rests on. Never write these numbers into a text.
- Never name, describe, praise or blame a person.
- "summary" is one or two sentences. Use short points in plain words for someone on a shop floor. Say it when the facts are too few to tell.`;

const point = z.object({ text: z.string(), facts: z.array(z.string()) });
const answer = z.object({
  summary: z.string(),
  points: z.array(point),
  next: z.array(point),
});

export type Explained = {
  summary: { text: string; unsure: boolean };
  points: { text: string; facts: string[]; unsure: boolean }[];
  next: { text: string; facts: string[]; unsure: boolean }[];
};

/** The answer with only the points that rest on facts that were sent. */
export function groundedPoints(
  value: z.infer<typeof answer>,
  facts: readonly Pick<Fact, "id" | "text">[],
): Explained {
  const ids = new Set(facts.map(({ id }) => id));
  const known = new Set(facts.flatMap(({ text }) => numbersIn(text)));
  const unsure = (text: string) => unknownNumbers(text, known).length > 0;
  // The facts are listed beside the text; "[1][2]" in it says nothing there.
  const words = (text: string, max: number) =>
    line(text.replace(/\s*\[(?:fact:)?\d+(?:\s*,\s*\d+)*\]/g, ""), max);
  const keep = (points: z.infer<typeof point>[]) =>
    points.slice(0, 12).flatMap((entry) => {
      const text = words(entry.text, 600);
      const named = [
        ...new Set(
          entry.facts
            .map((id) => id.replace(/[[\]\s]/g, "").replace(/^fact:/, ""))
            .filter((id) => ids.has(id)),
        ),
      ];
      return text && named.length > 0
        ? [{ text, facts: named, unsure: unsure(text) }]
        : [];
    });
  const summary = words(value.summary, 1_000) ?? "";
  return {
    summary: { text: summary, unsure: unsure(summary) },
    points: keep(value.points),
    next: keep(value.next),
  };
}

export async function explainFacts(
  reader: PlantReader,
  input: {
    feature: AiFeature;
    instructions: string;
    request: string;
    facts: readonly FactInput[];
    projectIds?: readonly string[];
    locale?: string;
  },
) {
  const facts = numberFacts(input.facts);
  const { value, evidence } = await askPlant(reader, {
    feature: input.feature,
    instructions: `${input.instructions}\n${RULES}`,
    request: input.request,
    evidence: facts.map(
      (fact): Evidence => ({
        id: `fact:${fact.id}`,
        text: fact.text,
        projectId: fact.projectId,
        maxChars: 1_500,
      }),
    ),
    projectIds: input.projectIds,
    answer,
    locale: input.locale,
    maxTokens: 3_000,
  });
  const sent = new Set(evidence.map(({ id }) => id));
  const shown = facts.filter(({ id }) => sent.has(`fact:${id}`));
  return {
    explanation: groundedPoints(value, shown),
    facts: shown.map(({ id, key, values, record }) => ({
      id,
      key,
      values,
      record: record ?? null,
    })),
  };
}
