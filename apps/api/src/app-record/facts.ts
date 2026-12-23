import {
  FINDABLE_RECORD_TYPES,
  RECORD_FACT_TYPES,
  type RecordFactType,
  type RecordFilter,
  recordFactType,
} from "./fact-types";
import {
  type AppRecordSummary,
  type AppRecordType,
  getAppRecordType,
} from "./registry";

// Reads records for an assistant: Ask AI, agents and MCP clients. Every read
// is a call of the record's own API route with the reader's credential, so
// the permission, the app switch and hidden projects are decided there and
// nowhere else. What comes back is cut to the type's allow-list
// (fact-types.ts).

export type RecordApiResult<T = unknown> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; message: string };

/** A caller of the API's own routes with one person's or run's credential. */
export type RecordApi = <T = unknown>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
) => Promise<RecordApiResult<T>>;

export type FactValue =
  | string
  | number
  | boolean
  | FactValue[]
  | { [key: string]: FactValue };
export type Facts = { [key: string]: FactValue };

export type RecordFacts = {
  /** The type asked for, for example item_bom. */
  type: string;
  id: string;
  number: string;
  title: string;
  status: string | null;
  /** The web path below /dashboard/workspace/{workspaceId}/. */
  path: string;
  projectId: string | null;
  facts: Facts;
};

export class RecordFactError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "RecordFactError";
  }
}

export const RECORD_MISSING = "Record not found";
const e = encodeURIComponent;

type Json = Record<string, unknown>;

/** Rows kept of any list inside a record. */
const MAX_ROWS = 60;
const MAX_TEXT = 1_500;

function leaf(value: unknown): FactValue | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "string") {
    return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const rows = value
      .slice(0, MAX_ROWS)
      .map(leaf)
      .filter((row): row is FactValue => row !== undefined);
    return rows.length > 0 ? rows : undefined;
  }
  // An object no path went into: a route changed shape, so it stays out.
  return undefined;
}

type Tree = Map<string, Tree>;

function treeOf(paths: readonly string[]): Tree {
  const root: Tree = new Map();
  for (const path of paths) {
    let at = root;
    for (const part of path.split(".")) {
      let next = at.get(part);
      if (!next) {
        next = new Map();
        at.set(part, next);
      }
      at = next;
    }
  }
  return root;
}

function pickTree(value: unknown, tree: Tree): FactValue | undefined {
  if (tree.size === 0) return leaf(value);
  if (Array.isArray(value)) {
    const rows = value
      .slice(0, MAX_ROWS)
      .map((row) => pickTree(row, tree))
      .filter((row): row is FactValue => row !== undefined);
    if (value.length > MAX_ROWS) rows.push(`${value.length - MAX_ROWS} more`);
    return rows.length > 0 ? rows : undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  const out: Facts = {};
  for (const [key, below] of tree) {
    const picked = pickTree((value as Json)[key], below);
    if (picked !== undefined) out[key] = picked;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The named fields of an answer; empty ones are left out. */
export function pickFacts(value: unknown, paths: readonly string[]): Facts {
  return (pickTree(value, treeOf(paths)) as Facts | undefined) ?? {};
}

const underAny = (path: string, roots: readonly string[]) =>
  roots.some((root) => path === root || path.startsWith(`${root}.`));

function fieldsOf(
  type: Pick<RecordFactType, "money" | "linked">,
  paths: readonly string[],
  options: ReadOptions,
  answer: Json,
): string[] {
  const kept = options.withoutLinked
    ? paths.filter((path) => !underAny(path, type.linked ?? []))
    : [...paths];
  // `pricesHidden` is the route's own word that this reader may not see them.
  if (options.money && answer.pricesHidden !== true) {
    kept.push(...(type.money ?? []));
  }
  return kept;
}

export type ReadOptions = {
  /** Prices and totals too, where the reader may see them. */
  money?: boolean;
  /** Drop fields that name other records (RecordFactType.linked). */
  withoutLinked?: boolean;
};

function failed(result: { status: number; message: string }): never {
  throw new RecordFactError(result.status, result.message);
}

/**
 * The ways a number may be written: people say SO-12 for SO-00012, so the
 * digits are tried with the zeros a number series pads with.
 */
export function numberSpellings(text: string): string[] {
  const code = text.trim();
  const match = code.match(/^(.*?[^\d])0*(\d{1,8})$/);
  const out = [code];
  if (match) {
    const [, prefix, digits] = match as unknown as [string, string, string];
    for (let width = digits.length; width <= 8; width++) {
      out.push(`${prefix}${digits.padStart(width, "0")}`);
    }
  }
  return [...new Set(out)];
}

/** Id of a record by its number, before any check: the read still decides. */
async function idByNumber(
  definition: AppRecordType,
  workspaceId: string,
  text: string,
): Promise<string | null> {
  if (!definition.findByNumber) return null;
  for (const code of numberSpellings(text)) {
    const [id] = await definition.findByNumber(workspaceId, code);
    if (id) return id;
  }
  return null;
}

/**
 * Which of these types have a record with this number, before any check: only
 * for choosing what to read, and the read still decides.
 */
export async function typesOfNumber(
  workspaceId: string,
  code: string,
  types: readonly string[],
): Promise<string[]> {
  // Several types can open one record (an item, its stock, its parts list):
  // the first listed stands for it.
  const own = types.filter((type) => recordFactType(type)?.recordType === type);
  const others = types.filter(
    (type) =>
      !own.includes(type) &&
      !own.includes(recordFactType(type)?.recordType ?? ""),
  );
  const found = await Promise.all(
    [...own, ...others]
      .filter((type) => recordFactType(type)?.recordType)
      .map(async (type) =>
        (await idByNumber(recordDefinition(type), workspaceId, code))
          ? type
          : null,
      ),
  );
  return found.filter((type) => type !== null);
}

async function summaryOf(
  definition: AppRecordType,
  workspaceId: string,
  idOrNumber: string,
): Promise<AppRecordSummary> {
  const byId = (await definition.load(workspaceId, [idOrNumber])).get(
    idOrNumber,
  );
  if (byId) return byId;
  const id = await idByNumber(definition, workspaceId, idOrNumber);
  const found = id
    ? (await definition.load(workspaceId, [id])).get(id)
    : undefined;
  if (!found) throw new RecordFactError(404, RECORD_MISSING);
  return found;
}

/**
 * The registered type behind a name. Types an assistant never reads (people
 * and what hangs off them) answer like unknown ones.
 */
export function recordDefinition(type: string): AppRecordType {
  const name = recordFactType(type)?.recordType ?? type;
  const definition = getAppRecordType(name);
  if (
    !definition ||
    definition.appKey === "people" ||
    definition.listOnly ||
    name === "member_skill"
  ) {
    throw new RecordFactError(
      404,
      `Unknown record type. Use one of: ${RECORD_FACT_TYPES.map((entry) => entry.type).join(", ")}`,
    );
  }
  return definition;
}

export type RecordReader = { workspaceId: string; api: RecordApi };

/**
 * One record by id or number. 404 when it doesn't exist or is hidden, 403
 * without its read permission or while its app is off.
 */
export async function readRecordFacts(
  reader: RecordReader,
  ref: { type: string; id: string },
  options: ReadOptions = {},
): Promise<RecordFacts> {
  const definition = recordDefinition(ref.type);
  const type = recordFactType(ref.type);
  const { workspaceId, api } = reader;
  // The record's own gate first: every type has it, and it answers a hidden
  // record exactly like a missing one.
  const summary = await summaryOf(definition, workspaceId, ref.id);
  const gate = await api(
    "GET",
    `/workspace/${e(workspaceId)}/records/${e(definition.type)}/${e(summary.id)}/history?limit=1`,
  );
  if (!gate.ok) failed(gate);
  let facts: Facts = {};
  if (type?.get) {
    const answer = await api<Json>("GET", type.get(workspaceId, summary.id));
    if (!answer.ok) failed(answer);
    facts = pickFacts(
      answer.data,
      fieldsOf(type, type.fields, options, answer.data),
    );
  }
  return {
    type: ref.type,
    id: summary.id,
    number: summary.number ?? summary.title,
    title: summary.title,
    status: summary.status,
    path: summary.path,
    projectId: summary.projectId ?? null,
    facts,
  };
}

export type FindRecords = {
  type: string;
  query?: string;
  filter?: string;
  by?: Partial<Record<RecordFilter, string>>;
  limit?: number;
};

const MAX_FOUND = 50;

/** Records of one type, as its own list answers them. */
export async function findRecordFacts(
  reader: RecordReader,
  input: FindRecords,
  options: ReadOptions = {},
): Promise<{ records: RecordFacts[]; more: boolean }> {
  const type = recordFactType(input.type);
  const list = type?.list;
  if (!type || !list) {
    throw new RecordFactError(
      400,
      `This type has no list. Use one of: ${FINDABLE_RECORD_TYPES.join(", ")}`,
    );
  }
  const { workspaceId, api } = reader;
  const params = new URLSearchParams();
  if (input.filter && input.filter !== "all") {
    const view = list.views[input.filter];
    if (!view) {
      throw new RecordFactError(
        400,
        `${input.type} has these filters: ${["all", ...Object.keys(list.views)].join(", ")}`,
      );
    }
    for (const [key, value] of Object.entries(view)) params.set(key, value);
  }
  for (const [filter, value] of Object.entries(input.by ?? {})) {
    if (!value) continue;
    const param = list.by[filter as RecordFilter];
    if (!param) {
      throw new RecordFactError(
        400,
        `${input.type} can't be narrowed by ${filter}`,
      );
    }
    // Opened as the reader, so a filter can't tell a hidden record exists.
    const other = await readRecordFacts(reader, { type: filter, id: value });
    params.set(param, other.id);
  }
  const query = input.query?.trim();
  if (query) params.set("q", query.slice(0, 100));
  const limit = Math.min(Math.max(input.limit ?? 20, 1), MAX_FOUND);
  if (list.limit) params.set("limit", String(limit));
  const search = params.toString();
  const answer = await api<Json>(
    "GET",
    `${list.path(workspaceId)}${search ? `?${search}` : ""}`,
  );
  if (!answer.ok) failed(answer);
  let rows = answer.data[list.rows];
  if (!Array.isArray(rows)) rows = [];
  // Lists match the text as it is stored: SO-12 finds nothing, SO-00012 does.
  if (query && (rows as unknown[]).length === 0 && type.recordType) {
    const definition = recordDefinition(input.type);
    const id = await idByNumber(definition, workspaceId, query);
    const number = id
      ? (await definition.load(workspaceId, [id])).get(id)?.number
      : null;
    if (number && number.toLowerCase() !== query.toLowerCase()) {
      return findRecordFacts(reader, { ...input, query: number }, options);
    }
  }
  const all = rows as Json[];
  const kept = all.slice(0, limit);
  const summaries = type.recordType
    ? await recordDefinition(input.type).load(
        workspaceId,
        kept.map((row) => String(row.id)),
      )
    : new Map<string, AppRecordSummary>();
  const total = answer.data.total;
  return {
    records: kept.map((row) => {
      const id = String(row.id);
      const summary = summaries.get(id);
      const item = row.item as Json | null | undefined;
      const number = summary?.number ?? row.number ?? item?.number ?? id;
      return {
        type: input.type,
        id,
        number: String(number),
        title: summary?.title ?? String(item?.name ?? number),
        status:
          summary?.status ??
          (typeof row.status === "string" ? row.status : null),
        path: summary?.path ?? `${type.app}`,
        projectId: summary?.projectId ?? null,
        facts: pickFacts(row, fieldsOf(type, list.fields, options, row)),
      };
    }),
    more:
      all.length > limit ||
      Boolean(answer.data.nextCursor) ||
      answer.data.more === true ||
      answer.data.truncated === true ||
      (typeof total === "number" && total > kept.length),
  };
}

/** `completedQuantity` as "completed quantity". */
const words = (key: string) =>
  key.replace(
    /([a-z])([A-Z])/g,
    (_, a: string, b: string) => `${a} ${b.toLowerCase()}`,
  );

function inline(value: FactValue): string {
  if (Array.isArray(value)) return value.map(inline).join("; ");
  if (typeof value !== "object") {
    // Lists of facts are one line each: text keeps to its own line.
    return String(value).replace(/\s*\n\s*/g, " / ");
  }
  const entries = Object.entries(value);
  if (entries.length === 1 && entries[0]) return inline(entries[0][1]);
  return entries
    .map(([key, item]) =>
      typeof item === "object" && !Array.isArray(item)
        ? `${words(key)} (${inline(item)})`
        : `${words(key)}: ${inline(item)}`,
    )
    .join(", ");
}

/** Facts as plain lines a model reads: `due date: 2026-12-24`. */
export function factLines(facts: Facts): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(facts)) {
    if (Array.isArray(value) && value.some((row) => typeof row === "object")) {
      lines.push(`${words(key)}:`);
      for (const row of value) lines.push(`- ${inline(row)}`);
    } else {
      lines.push(`${words(key)}: ${inline(value)}`);
    }
  }
  return lines.join("\n");
}
