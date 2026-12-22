import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AiScope } from "../ai/context";
import { isAiError } from "../ai/errors";
import {
  type AiRecordCaller,
  type AiRecordItem,
  findRecordContext,
  loadRecordContext,
  plantAnswerContext,
  recordCallerFor,
  recordTypeOnForAi,
} from "../ai/records";
import { internalApi } from "../ai-build/dispatch";
import {
  RECORD_FACT_TYPES,
  type RecordFilter,
  recordFactType,
} from "../app-record/fact-types";
import { recordDefinition, typesOfNumber } from "../app-record/facts";
import type { PlantAsk } from "../app-record/plant-answers";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import type { AskRecordPlan } from "./record-plan";
import { type AskItem, refText } from "./retrieve";
import type { AskContextRef } from "./schema";

// The record side of Ask: what a question's record plan asks for, read
// through ai/records.ts, as citable items plus facts that code worked out.
// What the person may not read is left out without a word, like a search
// that found nothing.

/** Records one question may bring. */
const MAX_RECORDS = 24;
/** Records shown of one list; the count covers all that were found. */
const MAX_LISTED = 12;
const COUNTED = 50;
/** Late orders of one list whose reasons are worked out. */
const MAX_EXPLAINED = 3;

/** A person's reach into the records, for one question. */
export type AskRecords = { caller: AiRecordCaller; types: string[] };

/** The record types in use here that this person and AI may both read. */
export async function askRecords(
  c: Context,
  scope: AiScope,
): Promise<AskRecords | null> {
  const on = await enabledWorkspaceApps(scope.workspaceId);
  if (on.length === 0) return null;
  const caller = await recordCallerFor(scope, internalApi(c));
  const may = await workspacePermissionChecker(c);
  const types = RECORD_FACT_TYPES.filter(({ type, recordType, app }) => {
    const definition = recordType ? recordDefinition(type) : null;
    const apps = [app, ...(definition?.otherAppKeys ?? [])];
    return (
      apps.some((key) => on.includes(key)) &&
      recordTypeOnForAi(caller, type) &&
      (!definition || may(definition.permissions.read))
    );
  }).map(({ type }) => type);
  return types.length > 0 ? { caller, types } : null;
}

/** The result, or null when the person may not read it or it isn't there. */
async function ifAllowed<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof HTTPException) return null;
    if (isAiError(error) && error.code === "AI_DISABLED") return null;
    throw error;
  }
}

/** The records pointed at with "@", in full. */
export async function mentionedRecords(
  records: AskRecords,
  refs: readonly AskContextRef[],
): Promise<AiRecordItem[]> {
  const wanted = refs.filter((ref) => ref.kind === "record" && ref.recordType);
  const items = await Promise.all(
    wanted.map((ref) => {
      const known = RECORD_FACT_TYPES.find(
        ({ recordType, get }) => recordType === ref.recordType && get,
      );
      return ifAllowed(
        loadRecordContext(
          records.caller,
          { type: known?.type ?? String(ref.recordType), id: ref.id },
          { maxChars: 5_000 },
        ),
      );
    }),
  );
  return items.filter((item) => item !== null);
}

function factsBlock(
  name: string,
  lines: readonly string[],
  where: Pick<AskItem, "projectId" | "dataTier"> = {
    projectId: null,
    dataTier: "private",
  },
): AskItem {
  return {
    kind: "record",
    id: `facts:${name}`,
    projectId: where.projectId,
    title: name,
    url: "",
    source: `facts:${name}`,
    author: null,
    text: lines.join("\n"),
    dataTier: where.dataTier,
    ref: null,
    updatedAt: null,
  };
}

/**
 * Lists match one text as it is, so each word is tried until something is
 * found, then as the customer, supplier or part the records belong to.
 */
async function findByWords(
  records: AskRecords,
  type: string,
  plan: AskRecordPlan,
) {
  const base = {
    type,
    limit: COUNTED,
    ...(plan.filter && recordFactType(type)?.list?.views[plan.filter]
      ? { filter: plan.filter }
      : {}),
  };
  const options = { money: plan.money };
  if (plan.terms.length === 0) {
    return ifAllowed(findRecordContext(records.caller, base, options));
  }
  const phrases = [...new Set([plan.terms.join(" "), ...plan.terms])];
  for (const query of phrases) {
    const found = await ifAllowed(
      findRecordContext(records.caller, { ...base, query }, options),
    );
    if (found === null || found.items.length > 0) return found;
  }
  const filters = Object.keys(
    recordFactType(type)?.list?.by ?? {},
  ) as RecordFilter[];
  for (const filter of filters) {
    if (!records.types.includes(filter)) continue;
    for (const query of phrases) {
      const others = await ifAllowed(
        findRecordContext(records.caller, { type: filter, query, limit: 2 }),
      );
      const [only] = others?.items.length === 1 ? others.items : [];
      if (!only) continue;
      return ifAllowed(
        findRecordContext(
          records.caller,
          { ...base, by: { [filter]: only.id } },
          options,
        ),
      );
    }
  }
  return { items: [], more: false };
}

const readable = (type: string) => type.replace(/_/g, " ");

/** Everything the plan asks for, most telling first. */
export async function retrieveAskRecords(
  records: AskRecords,
  plan: AskRecordPlan,
  mentioned: readonly AiRecordItem[] = [],
): Promise<AskItem[]> {
  const { caller, types } = records;
  const facts: AskItem[] = [];
  const found: AiRecordItem[] = [];

  const named = (
    await Promise.all(
      plan.codes.map(async (code) => {
        const candidates = await typesOfNumber(
          caller.scope.workspaceId,
          code,
          types,
        );
        return Promise.all(
          candidates
            .slice(0, 2)
            .map((type) =>
              ifAllowed(
                loadRecordContext(
                  caller,
                  { type, id: code },
                  { money: plan.money, maxChars: 5_000 },
                ),
              ),
            ),
        );
      }),
    )
  )
    .flat()
    .filter((item) => item !== null);

  const answerPlan = async (ask: PlantAsk) => {
    const answer = await ifAllowed(plantAnswerContext(caller, ask));
    if (!answer) return;
    const about = ask.question === "why_late" ? ` ${refText(ask.order)}` : "";
    facts.push(
      factsBlock(
        `${readable(ask.question)}${about}`,
        [
          ...answer.facts,
          ...answer.notChecked.map((part) => `Not checked: ${part}`),
        ],
        answer,
      ),
    );
    found.push(...answer.items);
  };
  if (plan.planning) {
    const asks: PlantAsk[] =
      plan.planning === "why_late"
        ? named
            .filter(({ recordType }) => recordType.endsWith("_order"))
            .map(({ number }) => ({
              question: "why_late" as const,
              order: number,
            }))
        : plan.planning === "runs_out"
          ? [{ question: "runs_out" as const, days: plan.days }]
          : await buildAsks(records, plan, named);
    for (const ask of asks) await answerPlan(ask);
  }
  // An order's own record leads; what a planning answer names follows.
  found.unshift(...named, ...mentioned);

  // A planning question is answered by its facts; a named record by itself.
  // Lists are for the rest, and for a kind asked for next to a name.
  const listed =
    plan.planning || (named.length > 0 && !plan.filter) ? [] : plan.types;
  for (const type of listed) {
    if (type === "item_bom") {
      const items = plan.terms.length
        ? await findByWords(records, "item", plan)
        : null;
      const parents = [
        ...named.filter(({ recordType }) => recordType === "item"),
        ...(items?.items ?? []),
      ];
      for (const item of parents.slice(0, 2)) {
        const bom = await ifAllowed(
          loadRecordContext(caller, { type, id: item.id }, { maxChars: 5_000 }),
        );
        if (bom) found.push(bom);
      }
      continue;
    }
    const list = await findByWords(records, type, plan);
    if (!list) continue;
    facts.push(
      factsBlock(`${readable(type)} list`, [
        `${readable(type)} records found${plan.filter ? ` (${readable(plan.filter)})` : ""}${plan.terms.length ? ` for "${refText(plan.terms.join(" "))}"` : ""}: ${list.more ? "more than " : ""}${list.items.length}.${list.items.length > MAX_LISTED ? ` The first ${MAX_LISTED} are below.` : ""}`,
      ]),
    );
    found.push(...list.items.slice(0, MAX_LISTED));
  }
  if (plan.explain) {
    const orders = found.filter(({ recordType }) =>
      recordType.endsWith("_order"),
    );
    for (const order of orders.slice(0, MAX_EXPLAINED)) {
      await answerPlan({ question: "why_late", order: order.number });
    }
  }
  // A named part: its bill of materials when that was the question.
  if (named.length > 0 && plan.types.includes("item_bom") && !listed.length) {
    for (const item of named.filter(
      ({ recordType }) => recordType === "item",
    )) {
      const bom = await ifAllowed(
        loadRecordContext(
          caller,
          { type: "item_bom", id: item.id },
          { maxChars: 5_000 },
        ),
      );
      if (bom) found.push(bom);
    }
  }
  return [...facts, ...citable(found).slice(0, MAX_RECORDS)];
}

/** "Can we build 20 brackets?": the part named, else everything we make. */
async function buildAsks(
  records: AskRecords,
  plan: AskRecordPlan,
  named: readonly AiRecordItem[],
) {
  const ask = {
    question: "can_build" as const,
    ...(plan.quantity ? { quantity: plan.quantity } : {}),
  };
  const items = named.filter(({ recordType }) => recordType === "item");
  if (items.length > 0) return items.map(({ id }) => ({ ...ask, item: id }));
  if (plan.terms.length === 0) return [{ question: ask.question }];
  const found = await findByWords(records, "item", {
    ...plan,
    filter: null,
    money: false,
  });
  // The words named no part ("anything useful"): what can be built at all.
  if (!found?.items.length) return [{ question: ask.question }];
  return found.items.slice(0, 3).map(({ id }) => ({ ...ask, item: id }));
}

/** Records as Ask items: [R:SO-00012], told apart when a number is shared. */
export function citable(found: readonly AiRecordItem[]): AskItem[] {
  const urls = new Map<string, string>();
  const seen = new Set<string>();
  return found.flatMap((item) => {
    const key = `${item.recordType}:${item.id}`;
    if (seen.has(key)) return [];
    seen.add(key);
    let ref = `R:${refText(item.number)}`;
    // One item's stock and bill of materials open the same page.
    if ((urls.get(ref) ?? item.url) !== item.url) {
      ref = `${ref} (${readable(item.recordType)})`;
    }
    urls.set(ref, item.url);
    return [{ ...item, source: ref, ref, updatedAt: null }];
  });
}
