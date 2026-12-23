import type { AppKey } from "@margaya/apps";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { internalApi } from "../ai-build/dispatch";
import type { RecordFilter } from "../app-record/fact-types";
import { recordFactType } from "../app-record/fact-types";
import {
  type Facts,
  factLines,
  findRecordFacts,
  type RecordApi,
  RecordFactError,
  type RecordFacts,
  type RecordReader,
  readRecordFacts,
  recordDefinition,
} from "../app-record/facts";
import {
  answerPlantQuestion,
  type PlantAsk,
} from "../app-record/plant-answers";
import {
  type AiContextItem,
  type AiScope,
  projectDataTier,
  resolveAiScope,
} from "./context";
import { AiError } from "./errors";
import { truncateText } from "./prompt";
import { loadWorkspaceAiPolicy } from "./workspace-settings";

// The records of the apps (work orders, orders, items, issues, ...) as AI
// context. The one way a record gets into a prompt:
//
// - read through its own API route with the asking person's credential, so
//   the permission, the app switch and hidden projects are checked there;
// - kept out when AI is off for its app, or when AI may not read its project;
// - cut to an allow-list without contact details, costs, pay or absence;
//   prices only when the caller asks for them and the person may see them;
// - returned as an untrusted context item with its link.

export type AiRecordCaller = {
  scope: AiScope;
  /** Calls the API as the person (or as the run) this is read for. */
  api: RecordApi;
  /** Apps whose records AI must leave alone in this workspace. */
  disabledApps: readonly AppKey[];
};

export type AiRecordItem = AiContextItem & {
  recordType: string;
  number: string;
  status: string | null;
  facts: Facts;
};

/** The caller of the request in flight. Run `requireAiFeature` first. */
export async function recordCaller(c: Context): Promise<AiRecordCaller> {
  const scope = await resolveAiScope(c);
  return recordCallerFor(scope, internalApi(c));
}

/** A caller for work outside the person's own request, such as an agent run. */
export async function recordCallerFor(
  scope: AiScope,
  api: RecordApi,
): Promise<AiRecordCaller> {
  const policy = await loadWorkspaceAiPolicy(scope.workspaceId);
  return { scope, api, disabledApps: policy.disabledApps };
}

/** The apps a type belongs to; it is off for AI only when all of them are. */
function appsOf(type: string): readonly AppKey[] {
  const listed = recordFactType(type);
  if (listed && !listed.recordType) return [listed.app];
  const definition = recordDefinition(type);
  // Stock is read of an item, but it is Inventory's to switch off.
  if (listed && listed.app !== definition.appKey) {
    return [listed.app, ...(definition.otherAppKeys ?? [])];
  }
  return [definition.appKey, ...(definition.otherAppKeys ?? [])];
}

export function recordTypeOnForAi(
  caller: Pick<AiRecordCaller, "disabledApps">,
  type: string,
): boolean {
  return appsOf(type).some((app) => !caller.disabledApps.includes(app));
}

function assertTypeOn(caller: AiRecordCaller, type: string) {
  if (!recordTypeOnForAi(caller, type)) {
    throw new AiError("AI_DISABLED", "AI is turned off for this app");
  }
}

const readerOf = (caller: AiRecordCaller): RecordReader => ({
  workspaceId: caller.scope.workspaceId,
  api: caller.api,
});

/** Whether AI may read the record's project, when it has one. */
const inScope = (caller: AiRecordCaller, record: RecordFacts) =>
  record.projectId === null || caller.scope.projectIds.has(record.projectId);

function asItem(
  scope: AiScope,
  record: RecordFacts,
  maxChars: number,
): AiRecordItem {
  const { number, title, status } = record;
  const name = title && title !== number ? `${number} ${title}` : number;
  const body = factLines(record.facts);
  return {
    kind: "record",
    id: record.id,
    projectId: record.projectId,
    title: name,
    url: `/dashboard/workspace/${scope.workspaceId}/${record.path}`,
    source: `${record.type}:${number}`,
    author: null,
    text: truncateText(
      [
        `${record.type.replace(/_/g, " ")} ${name}`,
        // The list and page name their own status; other types only have this.
        status && record.facts.status === undefined ? `status: ${status}` : "",
        body,
      ]
        .filter(Boolean)
        .join("\n"),
      maxChars,
    ),
    dataTier: record.projectId
      ? projectDataTier(scope, record.projectId)
      : "private",
    recordType: record.type,
    number,
    status,
    facts: record.facts,
  };
}

/** Expected refusals as HTTP errors, for routes. */
function asHttp(error: unknown): never {
  if (error instanceof RecordFactError) {
    const status = error.status;
    throw new HTTPException(
      status === 400 || status === 403 || status === 404 ? status : 502,
      { message: error.message },
    );
  }
  throw error;
}

/**
 * One record as untrusted context, by id or number ("SO-12"). 404 when it is
 * missing, hidden, or in a project AI may not read; 403 without the read
 * permission or with the app off; AI_DISABLED when AI is off for the app.
 */
export async function loadRecordContext(
  caller: AiRecordCaller,
  ref: { type: string; id: string },
  options: { money?: boolean; maxChars?: number } = {},
): Promise<AiRecordItem> {
  try {
    assertTypeOn(caller, ref.type);
    const record = await readRecordFacts(readerOf(caller), ref, {
      money: options.money,
      withoutLinked: caller.scope.excludedProjectIds.size > 0,
    });
    if (!inScope(caller, record)) {
      throw new HTTPException(404, { message: "Record not found" });
    }
    return asItem(caller.scope, record, options.maxChars ?? 6_000);
  } catch (error) {
    return asHttp(error);
  }
}

/**
 * Records of one type as untrusted context, found by text, a named filter
 * ("late", "open") or another record. Those AI may not read are left out.
 */
export async function findRecordContext(
  caller: AiRecordCaller,
  input: {
    type: string;
    query?: string;
    filter?: string;
    by?: Partial<Record<RecordFilter, string>>;
    limit?: number;
  },
  options: { money?: boolean; maxChars?: number } = {},
): Promise<{ items: AiRecordItem[]; more: boolean }> {
  try {
    assertTypeOn(caller, input.type);
    const found = await findRecordFacts(readerOf(caller), input, {
      money: options.money,
      withoutLinked: caller.scope.excludedProjectIds.size > 0,
    });
    return {
      items: found.records
        .filter((record) => inScope(caller, record))
        .map((record) =>
          asItem(caller.scope, record, options.maxChars ?? 1_500),
        ),
      more: found.more,
    };
  } catch (error) {
    return asHttp(error);
  }
}

/**
 * Why an order is late, what can be built, what runs out: facts calculated by
 * planning and scheduling, with the records they are about.
 */
export async function plantAnswerContext(
  caller: AiRecordCaller,
  ask: PlantAsk,
): Promise<{
  facts: string[];
  notChecked: string[];
  items: AiRecordItem[];
  /** Where the facts may be sent: the strictest project they name. */
  projectId: string | null;
  dataTier: AiRecordItem["dataTier"];
}> {
  if (ask.question === "why_late" && ask.type) assertTypeOn(caller, ask.type);
  try {
    const answer = await answerPlantQuestion(
      {
        ...readerOf(caller),
        mayRead: (projectId) => caller.scope.projectIds.has(projectId),
        withoutLinked: caller.scope.excludedProjectIds.size > 0,
        mayUseApp: (app) => !caller.disabledApps.includes(app),
        mayUseType: (type) => recordTypeOnForAi(caller, type),
      },
      ask,
    );
    const restricted = answer.projectIds.find((id) =>
      caller.scope.restrictedProjectIds.has(id),
    );
    return {
      facts: answer.facts,
      notChecked: answer.notChecked,
      projectId: restricted ?? answer.projectIds[0] ?? null,
      dataTier: restricted ? "restricted" : "private",
      items: answer.records
        .filter((record) => recordTypeOnForAi(caller, record.type))
        .map((record) => asItem(caller.scope, record, 1_500)),
    };
  } catch (error) {
    return asHttp(error);
  }
}
