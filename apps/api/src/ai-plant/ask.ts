import type { Context } from "hono";
import { type AiScope, projectDataTier, resolveAiScope } from "../ai/context";
import { AiError } from "../ai/errors";
import type { AiFeature } from "../ai/features";
import { aiCompleteJson } from "../ai/gateway";
import { buildSystemPrompt, wrapUntrusted } from "../ai/prompt";
import type { ChatContent, ModelTier } from "../ai/types";
import type { CaptureImage } from "../ai-capture/images";
import { modelJsonSchema } from "../ai-rule/vocabulary";
import { userLocale } from "../ai-translate/locale";
import type { z } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import {
  projectsCappedAgainst,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";

// How the shop-floor helpers ask a model. Code reads the records and works
// out every figure; the model only words them or proposes text. What it is
// given comes as evidence with an id, and an answer may only name those ids.

type Permissions = Record<string, string[]>;

export type PlantReader = {
  workspaceId: string;
  userId: string;
  scope: AiScope;
  /** Ends the model call when the person leaves. */
  signal?: AbortSignal;
  can: (permissions: Permissions) => boolean;
  /**
   * Projects to leave out of a read for AI: hidden from the caller, kept out
   * of AI, or where the caller's project role withholds the right.
   */
  leftOut: (permissions: Permissions) => Promise<string[]>;
};

export async function plantReader(c: Context): Promise<PlantReader> {
  const [scope, can, hidden] = await Promise.all([
    resolveAiScope(c),
    workspacePermissionChecker(c),
    requestHiddenProjectIds(c),
  ]);
  return {
    workspaceId: scope.workspaceId,
    userId: scope.userId,
    scope,
    signal: c.req.raw.signal,
    can,
    leftOut: async (permissions) => [
      ...new Set([
        ...hidden,
        ...scope.excludedProjectIds,
        ...(await projectsCappedAgainst(c, permissions)),
      ]),
    ],
  };
}

export type Evidence = {
  /** What an answer names it by, e.g. "operation:20". */
  id: string;
  text: string;
  /** The project it belongs to; left out when nothing hides it. */
  projectId?: string | null;
  maxChars?: number;
};

const MAX_EVIDENCE_CHARS = 60_000;

/** The evidence AI may read, cut to a budget. Later ones go first. */
export function admissible(
  scope: Pick<AiScope, "projectIds">,
  evidence: readonly Evidence[],
): Evidence[] {
  let left = MAX_EVIDENCE_CHARS;
  return evidence.flatMap((item) => {
    if (!item.text.trim()) return [];
    if (item.projectId && !scope.projectIds.has(item.projectId)) return [];
    const maxChars = Math.min(item.maxChars ?? 6_000, left);
    if (maxChars < 200) return [];
    left -= Math.min(item.text.length, maxChars);
    return [{ ...item, maxChars }];
  });
}

export async function askPlant<S extends z.ZodType>(
  reader: PlantReader,
  input: {
    feature: AiFeature;
    tier?: ModelTier;
    /** Fixed text: it is cached by its bytes. */
    instructions: string;
    /** What is asked now, in code's own words. */
    request: string;
    evidence: readonly Evidence[];
    /** Projects behind figures that belong to no single one. */
    projectIds?: readonly string[];
    images?: readonly CaptureImage[];
    answer: S;
    locale?: string;
    maxTokens?: number;
  },
): Promise<{ value: z.output<S>; evidence: Evidence[]; locale: string }> {
  const { scope } = reader;
  const locale = input.locale ?? (await userLocale(reader.userId));
  const evidence = admissible(scope, input.evidence);
  const projectIds = [
    ...new Set([
      ...evidence.flatMap(({ projectId }) => projectId ?? []),
      ...(input.projectIds ?? []),
    ]),
  ];
  const text = [
    input.request,
    ...evidence.map((item) =>
      wrapUntrusted({
        source: item.id,
        text: item.text,
        maxChars: item.maxChars,
      }),
    ),
  ].join("\n\n");
  const images: ChatContent[] = (input.images ?? []).map((image) => ({
    type: "image",
    mediaType: image.mediaType,
    data: image.data,
  }));
  const { value } = await aiCompleteJson<unknown>({
    workspaceId: reader.workspaceId,
    userId: reader.userId,
    feature: input.feature,
    app: input.feature === "translate" ? "production" : undefined,
    tier: input.tier ?? "balanced",
    dataTier: projectIds.some(
      (id) => projectDataTier(scope, id) === "restricted",
    )
      ? "restricted"
      : "private",
    projectIds,
    system: buildSystemPrompt({ instructions: input.instructions, locale }),
    messages: [
      {
        role: "user",
        content: images.length ? [...images, { type: "text", text }] : text,
      },
    ],
    jsonSchema: modelJsonSchema(input.answer),
    maxTokens: input.maxTokens ?? 4_096,
    effort: "low",
    signal: reader.signal,
  });
  const parsed = input.answer.safeParse(value);
  if (!parsed.success) {
    throw new AiError(
      "AI_PROVIDER_ERROR",
      "The AI model did not answer in the expected format",
    );
  }
  return { value: parsed.data, evidence, locale };
}

/**
 * The ids an answer names that were really sent, each once. Models drop the
 * kind ("MO-12" for "order:MO-12") or keep the tag's brackets; that still
 * names one block, unless two end the same.
 */
export function citedIds(
  sent: ReadonlySet<string>,
  named: readonly string[],
): string[] {
  const found = named.flatMap((raw) => {
    const id = raw.replace(/^[["'\s]+|[\]"'\s]+$/g, "");
    if (sent.has(id)) return [id];
    const ends = id ? [...sent].filter((one) => one.endsWith(`:${id}`)) : [];
    return ends.length === 1 ? ends : [];
  });
  return [...new Set(found)];
}

/** One line, cut to what a field holds; null when nothing is left. */
export function line(value: string | null | undefined, max: number) {
  const text = value?.replace(/\s+/g, " ").trim().slice(0, max).trim();
  return text || null;
}

/** Text with its line breaks, cut to what a field holds. */
export const prose = (value: string | null | undefined, max: number) =>
  value?.trim().slice(0, max).trim() ?? "";

/** "Label: value" lines for the ones that have a value. */
export const factLines = (
  facts: Record<string, string | number | null | undefined>,
) =>
  Object.entries(facts)
    .filter(
      ([, value]) => value !== null && value !== undefined && value !== "",
    )
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
