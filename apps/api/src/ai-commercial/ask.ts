import type { AppKey } from "@margaya/apps";
import type { Context } from "hono";
import { requireAiEnabled, requireAiUse } from "../ai/access";
import { type AiScope, resolveAiScope } from "../ai/context";
import type { AiFeature } from "../ai/features";
import { aiStream } from "../ai/gateway";
import { buildSystemPrompt, wrapUntrusted } from "../ai/prompt";
import { respondWithAi } from "../ai/sse";
import type { DataTier } from "../ai/types";
import { userLocale } from "../ai-translate/locale";
import { requestHiddenProjectIds } from "../project/visibility";
import { numbersNotIn } from "./numbers";

// How sales, purchasing and planning ask a model to put something into
// words: the facts are worked out by code, given as data, and streamed back
// as text a person reads or edits. Nothing is saved or sent from here.

/** After the route's own right and app: AI on here, and theirs to use. */
export const aiHelp = (app: AppKey) =>
  [requireAiUse, requireAiEnabled(app)] as const;

export type Facts = {
  /** Whole sentences and "Label: value" lines, in English. */
  lines: string[];
  /** Text people or outside systems wrote, each under its name. */
  texts?: { source: string; text: string; maxChars?: number }[];
};

export const label = (
  name: string,
  value: string | number | null | undefined,
): string[] =>
  value === null || value === undefined || value === ""
    ? []
    : [`${name}: ${value}`];

/** Names and descriptions sit among the facts, so all of it is data. */
export function factsPrompt(facts: Facts, request: string): string {
  return [
    "Facts:",
    wrapUntrusted({
      source: "facts",
      text: facts.lines.join("\n") || "(none)",
      maxChars: 24_000,
    }),
    ...(facts.texts ?? [])
      .filter(({ text }) => text.trim())
      .flatMap(({ source, text, maxChars }) => [
        `${source}:`,
        wrapUntrusted({ source, text, maxChars: maxChars ?? 8_000 }),
      ]),
    request,
  ].join("\n\n");
}

export async function askInWords(
  c: Context,
  input: {
    feature: AiFeature;
    app: AppKey;
    tier?: "fast" | "balanced";
    /** Fixed text: it is cached by its bytes. */
    instructions: string;
    request: string;
    facts: Facts;
    projectIds?: readonly string[];
    dataTier?: DataTier;
    locale?: string;
    maxTokens?: number;
  },
) {
  const workspaceId = c.get("workspaceId") as string;
  const userId = c.get("userId") as string;
  const locale = input.locale ?? (await userLocale(userId));
  const prompt = factsPrompt(input.facts, input.request);
  const stream = await aiStream({
    workspaceId,
    userId,
    feature: input.feature,
    app: input.app,
    tier: input.tier ?? "fast",
    projectIds: input.projectIds ?? [],
    dataTier: input.dataTier ?? "private",
    system: buildSystemPrompt({ instructions: input.instructions, locale }),
    messages: [{ role: "user", content: prompt }],
    maxTokens: input.maxTokens ?? 1_500,
    effort: "low",
    signal: c.req.raw.signal,
  });
  return respondWithAi(c, stream, {
    finalize: ({ text }) => ({
      unknownNumbers: numbersNotIn(text, prompt),
    }),
  });
}

/**
 * The projects to treat as hidden while collecting facts for a model: those
 * the caller can't see, those with AI off, and restricted ones other than
 * `own`, the project the call is accounted to.
 */
export async function aiSight(
  c: Context,
  own?: string | null,
): Promise<{ scope: AiScope; hiddenProjectIds: string[] }> {
  const [scope, hidden] = await Promise.all([
    resolveAiScope(c),
    requestHiddenProjectIds(c),
  ]);
  return {
    scope,
    hiddenProjectIds: [
      ...new Set([
        ...hidden,
        ...scope.excludedProjectIds,
        ...[...scope.restrictedProjectIds].filter((id) => id !== own),
      ]),
    ],
  };
}

export const FACT_RULES = `- Use ONLY the facts given. Never compute, round, estimate or invent a number, a date or a name: copy them. Write dates and numbers the way people write them in the answer language.
- When a fact is missing, leave it out or say it is not known. Say nothing about why the facts are incomplete.`;
