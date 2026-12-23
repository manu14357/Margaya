import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  type AppRecordType,
  type RecordViewer,
  visibleSummaries,
} from "../app-record/registry";
import db from "../database";
import {
  inventoryLocationTable,
  itemGtinTable,
  itemTable,
  lotTable,
  registerItemTable,
} from "../database/schema";
import { BIN_RECORD_TYPE } from "../inventory-stock/types";
import { findTaskByKey } from "../search/sources";
import { parseTextQuery } from "../search/text-query";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { type Gs1Data, parseGs1 } from "./gs1";

// Scan lookup: what a scanned code opens. Read-only by design ("a scan
// opens, a tap writes"): resolving never starts a timer, moves stock or
// changes anything, so a repeated scan is harmless.
//
// A code may hold:
// - a link to a page of this workspace (a QR label): its path is returned
//   as is, and the page applies its own access checks when opened;
// - a task key (WEB-12);
// - an asset or location code from the register; a location that holds stock
//   opens its stock page for whoever may read stock;
// - an app record's number (QI-0042, MO-0007), for apps that are on and
//   whose read permission the caller holds;
// - a GS1 code (gs1.ts): its handling unit by SSCC, its item by GTIN (the
//   item's GTINs, or an item numbered with the GTIN), and that item's batch
//   or serial number. Nothing else is looked up for a GS1 code.

export const MAX_SCAN_CODE = 512;

export type ScanMatch = {
  kind: "path" | "task" | "asset" | "record";
  /** For records, the record type; for others the kind. */
  recordType: string;
  recordId: string | null;
  label: string;
  /** Web path below /dashboard/workspace/{workspaceId}/. */
  path: string;
};

const WORKSPACE_PATH =
  /^\/dashboard\/workspace\/([^/?#]+)\/([^?#]*)(?:\?([^#]*))?/;

// A label may open one record inside a tab (a kanban card); nothing else in
// a link's query is kept.
const LABEL_SEARCH_KEYS = ["tab", "view"] as const;
const LABEL_SEARCH_VALUE = /^[\w-]{1,64}$/;

function labelSearch(raw: string | undefined): string {
  if (!raw) return "";
  const given = new URLSearchParams(raw);
  const kept = new URLSearchParams();
  for (const key of LABEL_SEARCH_KEYS) {
    const value = given.get(key);
    if (value && LABEL_SEARCH_VALUE.test(value)) kept.set(key, value);
  }
  return kept.size > 0 ? `?${kept}` : "";
}

/** Trims what wedge scanners add: whitespace and control characters. */
export function normalizeScanCode(raw: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: scanners send them
  return raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

/**
 * The page a scanned link points at inside `workspaceId`, or null. Only
 * links to this workspace's pages count; links to other sites, other
 * workspaces or outside the dashboard are not followed.
 */
export function workspacePathOf(
  code: string,
  workspaceId: string,
  allowedOrigins: readonly string[],
): string | null {
  let pathname: string;
  if (code.startsWith("/")) {
    pathname = code;
  } else {
    let url: URL;
    try {
      url = new URL(code);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!allowedOrigins.includes(url.origin)) return null;
    pathname = url.pathname + url.search;
  }
  const match = WORKSPACE_PATH.exec(pathname);
  if (!match?.[1] || match[2] === undefined) return null;
  let target: string;
  try {
    target = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (target !== workspaceId) return null;
  const rest = match[2].replace(/\/+$/, "");
  if (rest.split("/").some((segment) => segment === ".." || segment === ".")) {
    return null;
  }
  return rest + labelSearch(match[3]);
}

/** Where a label's link may point: the web app, and the page that asked. */
export function allowedOrigins(origin: string | undefined): string[] {
  const origins = new Set<string>();
  for (const value of [
    process.env.MARGAYA_CLIENT_URL || "http://localhost:5173",
    origin,
  ]) {
    if (!value) continue;
    try {
      origins.add(new URL(value).origin);
    } catch {
      // Not a URL: ignored.
    }
  }
  return [...origins];
}

type RecordLookup = {
  workspaceId: string;
  recordTypes: readonly AppRecordType[];
  viewer: RecordViewer;
};

/** The records of `type` among `ids` the viewer may open, as matches. */
async function recordMatches(
  input: RecordLookup,
  type: string,
  ids: readonly string[],
): Promise<ScanMatch[]> {
  const definition = input.recordTypes.find((entry) => entry.type === type);
  if (!definition || ids.length === 0) return [];
  const summaries = await visibleSummaries(
    definition,
    input.viewer,
    (await definition.load(input.workspaceId, ids)).values(),
  );
  return summaries.map((summary) => ({
    kind: "record",
    recordType: definition.type,
    recordId: summary.id,
    label: summary.number
      ? `${summary.number} ${summary.title}`
      : summary.title,
    path: summary.path,
  }));
}

/** The GTIN in the forms an item may be numbered with: 14, 13, 12 or 8 digits. */
export function gtinForms(gtin: string): string[] {
  const forms = new Set([gtin]);
  for (const length of [13, 12, 8]) {
    const cut = gtin.slice(gtin.length - length);
    if (/^0+$/.test(gtin.slice(0, gtin.length - length))) forms.add(cut);
  }
  return [...forms];
}

/**
 * What a GS1 code names: its handling unit (SSCC), its item (GTIN) and that
 * item's batch or serial number, each only where the viewer may open it.
 */
export async function resolveGs1(
  input: RecordLookup,
  data: Gs1Data,
): Promise<ScanMatch[]> {
  const matches: ScanMatch[] = [];
  const units = input.recordTypes.find(
    (entry) => entry.type === "handling_unit",
  );
  if (data.sscc && units?.findByNumber) {
    const ids = await units.findByNumber(input.workspaceId, data.sscc);
    matches.push(...(await recordMatches(input, "handling_unit", ids)));
  }
  const gtin = data.gtin ?? data.contentGtin;
  if (!gtin) return matches;
  const forms = gtinForms(gtin);
  const items = await db
    .selectDistinct({ id: itemTable.id })
    .from(itemTable)
    .leftJoin(itemGtinTable, eq(itemGtinTable.itemId, itemTable.id))
    .where(
      and(
        eq(itemTable.workspaceId, input.workspaceId),
        or(eq(itemGtinTable.gtin, gtin), inArray(itemTable.number, forms)),
      ),
    )
    .limit(5);
  const itemMatches = await recordMatches(
    input,
    "item",
    items.map((row) => row.id),
  );
  matches.push(...itemMatches);
  const lotNumber = data.serial ?? data.batch;
  if (lotNumber && itemMatches.length > 0) {
    const lots = await db
      .select({ id: lotTable.id })
      .from(lotTable)
      .where(
        and(
          eq(lotTable.workspaceId, input.workspaceId),
          inArray(
            lotTable.itemId,
            itemMatches.flatMap((match) => match.recordId ?? []),
          ),
          sql`lower(${lotTable.number}) = lower(${lotNumber})`,
        ),
      )
      .limit(5);
    // The batch or serial first: it is what the code is most about.
    matches.unshift(
      ...(await recordMatches(
        input,
        "inventory_lot",
        lots.map((row) => row.id),
      )),
    );
  }
  return matches;
}

export async function resolveScanCode(input: {
  workspaceId: string;
  code: string;
  hidden: readonly string[];
  canReadAssets: boolean;
  recordTypes: readonly AppRecordType[];
  /** Who scans: records of projects hidden from them are not found. */
  viewer: RecordViewer;
  allowedOrigins: readonly string[];
}): Promise<ScanMatch[]> {
  const gs1 = parseGs1(input.code);
  if (gs1) return resolveGs1(input, gs1);
  const code = normalizeScanCode(input.code);
  if (!code) return [];

  const path = workspacePathOf(code, input.workspaceId, input.allowedOrigins);
  if (path !== null) {
    return [
      { kind: "path", recordType: "path", recordId: null, label: code, path },
    ];
  }

  const matches: ScanMatch[] = [];
  const canReadBins = input.recordTypes.some(
    (definition) => definition.type === BIN_RECORD_TYPE,
  );
  const [tasks, assets, bins, records] = await Promise.all([
    findTaskByKey({
      workspaceIds: [input.workspaceId],
      hidden: input.hidden,
      query: parseTextQuery(code),
      limit: 1,
    }),
    input.canReadAssets
      ? db
          .select({
            id: registerItemTable.id,
            name: registerItemTable.name,
            code: registerItemTable.code,
          })
          .from(registerItemTable)
          .where(
            and(
              eq(registerItemTable.workspaceId, input.workspaceId),
              sql`lower(${registerItemTable.code}) = lower(${code})`,
            ),
          )
          .limit(1)
      : Promise.resolve([]),
    canReadBins
      ? db
          .select({
            id: registerItemTable.id,
            name: registerItemTable.name,
            code: registerItemTable.code,
          })
          .from(inventoryLocationTable)
          .innerJoin(
            registerItemTable,
            eq(registerItemTable.id, inventoryLocationTable.registerItemId),
          )
          .where(
            and(
              eq(inventoryLocationTable.workspaceId, input.workspaceId),
              sql`lower(${registerItemTable.code}) = lower(${code})`,
            ),
          )
          .limit(1)
      : Promise.resolve([]),
    Promise.all(
      input.recordTypes.map(async (definition) => {
        if (!definition.findByNumber) return [];
        const ids = await definition.findByNumber(input.workspaceId, code);
        if (ids.length === 0) return [];
        const summaries = await visibleSummaries(
          definition,
          input.viewer,
          (await definition.load(input.workspaceId, ids)).values(),
        );
        return summaries.map(
          (summary): ScanMatch => ({
            kind: "record",
            recordType: definition.type,
            recordId: summary.id,
            label: summary.number
              ? `${summary.number} ${summary.title}`
              : summary.title,
            path: summary.path,
          }),
        );
      }),
    ),
  ]);

  for (const task of tasks) {
    matches.push({
      kind: "task",
      recordType: "task",
      recordId: task.id,
      label: `${formatTaskKey(task.projectSlug ?? "", task.taskNumber)} ${task.title}`,
      path: `project/${task.projectId}/task/${task.id}`,
    });
  }
  for (const bin of bins) {
    matches.push({
      kind: "record",
      recordType: BIN_RECORD_TYPE,
      recordId: bin.id,
      label: `${bin.code} ${bin.name}`,
      path: `inventory/locations/${bin.id}`,
    });
  }
  for (const asset of assets) {
    // The same place: one code, one page.
    if (bins.some((bin) => bin.id === asset.id)) continue;
    matches.push({
      kind: "asset",
      recordType: "asset",
      recordId: asset.id,
      label: `${asset.code} ${asset.name}`,
      path: `assets/${asset.id}`,
    });
  }
  for (const list of records) matches.push(...list);
  return matches;
}
