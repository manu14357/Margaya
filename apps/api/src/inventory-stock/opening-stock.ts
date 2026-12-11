import { createHash } from "node:crypto";
import {
  compareDecimal,
  conversionPath,
  decimalPlaces,
  isDecimalString,
  scaleByFactors,
  unitCodeKey,
} from "@margaya/apps";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryDocumentTable,
  inventoryLocationTable,
  itemTable,
  registerItemTable,
  siteTable,
  unitConversionTable,
  unitTable,
} from "../database/schema";
import {
  type Executor,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { checkStock, notStockedProblem } from "../inventory/ledger";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
import type { NewLineRow } from "../inventory-document/lines";
import { postLocked } from "../inventory-document/post";
import { postingDateProblem } from "../inventory-document/rules";
import { insertDocument } from "../inventory-document/store";
import {
  isCalendarDay,
  loadItemLotRules,
  loadLotProperties,
  MAX_LOT_NUMBER,
  newLotProblems,
} from "../lot/rules";
import { findLotsByNumber, isTracked } from "../lot/service";
import { type RecordImportReport, runRecordImport } from "../record-import";
import {
  assertPreflight,
  type PostingProblem,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { MAX_OPENING_ROWS } from "./types";

// Opening stock: a file of what is on the shelves the day stock starts being
// kept. It becomes posted receipts with the purpose "opening_stock", one per
// site and at most LINES_PER_DOCUMENT lines each, so it can be read, voided
// and corrected like any other stock document.
//
// - The whole file is checked first; while any row has a problem nothing is
//   written, and a dry run never writes.
// - Each document keeps the hash of its rows. The same rows again are
//   refused, whatever the order of the lines or the file's name, until the
//   earlier document is voided.

const LINES_PER_DOCUMENT = 500;

const COLUMNS = [
  { key: "item", aliases: ["number", "item_number", "part"], required: true },
  { key: "revision", aliases: ["rev"] },
  { key: "kind", aliases: ["item_kind"] },
  { key: "site", aliases: ["site_code"] },
  { key: "location", aliases: ["bin", "location_code"] },
  { key: "quantity", aliases: ["qty", "on_hand"], required: true },
  { key: "unit", aliases: ["uom", "unit_code"] },
  {
    key: "lot",
    aliases: ["lot_number", "batch", "batch_number", "serial", "serial_number"],
  },
  { key: "expires_on", aliases: ["expiry_date", "expires", "expiry"] },
  { key: "note", aliases: ["comment", "notes"] },
] as const;
type ColumnKey = (typeof COLUMNS)[number]["key"];

type CatalogItem = StockItem & { isCurrentRevision: boolean };
type OpeningRow = {
  item: CatalogItem;
  siteId: string;
  binId: string | null;
  /** In the item's own unit. */
  quantity: string;
  enteredQuantity: string | null;
  enteredUnitId: string | null;
  conversionFactor: string;
  /** Batch and serial items: one row per lot. */
  lot: string | null;
  expiresOn: string | null;
  note: string | null;
};

const keyOf = (text: string) => text.trim().toLowerCase();

async function loadCatalog(workspaceId: string) {
  const [items, sites, bins, units, conversions] = await Promise.all([
    db
      .select({
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        kind: itemTable.kind,
        tracking: itemTable.tracking,
        active: itemTable.active,
        revisionStatus: itemTable.revisionStatus,
        isCurrentRevision: itemTable.isCurrentRevision,
        categoryId: itemTable.categoryId,
        unitId: itemTable.unitId,
        unitCode: unitTable.code,
        unitDecimals: unitTable.decimals,
        unitDimension: unitTable.dimension,
      })
      .from(itemTable)
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(eq(itemTable.workspaceId, workspaceId)),
    db
      .select({ id: siteTable.id, code: siteTable.code, name: siteTable.name })
      .from(siteTable)
      .where(
        and(
          eq(siteTable.workspaceId, workspaceId),
          isNull(siteTable.archivedAt),
        ),
      ),
    db
      .select({
        id: registerItemTable.id,
        code: registerItemTable.code,
        siteId: inventoryLocationTable.siteId,
        active: inventoryLocationTable.active,
      })
      .from(inventoryLocationTable)
      .innerJoin(
        registerItemTable,
        eq(registerItemTable.id, inventoryLocationTable.registerItemId),
      )
      .where(eq(inventoryLocationTable.workspaceId, workspaceId)),
    db
      .select({
        id: unitTable.id,
        code: unitTable.code,
        decimals: unitTable.decimals,
      })
      .from(unitTable)
      .where(eq(unitTable.workspaceId, workspaceId)),
    db
      .select({
        fromUnitId: unitConversionTable.fromUnitId,
        toUnitId: unitConversionTable.toUnitId,
        factor: unitConversionTable.factor,
      })
      .from(unitConversionTable)
      .where(eq(unitConversionTable.workspaceId, workspaceId)),
  ]);
  const byNumber = new Map<string, CatalogItem[]>();
  for (const item of items) {
    const key = keyOf(item.number);
    byNumber.set(key, [...(byNumber.get(key) ?? []), item]);
  }
  return {
    byNumber,
    sites,
    siteByKey: new Map(
      sites.flatMap((site) => [
        [keyOf(site.name), site] as const,
        [keyOf(site.code), site] as const,
      ]),
    ),
    binByCode: new Map(bins.map((bin) => [keyOf(bin.code), bin])),
    unitByCode: new Map(units.map((unit) => [unitCodeKey(unit.code), unit])),
    conversions,
  };
}
type Catalog = Awaited<ReturnType<typeof loadCatalog>>;

type Problem = { column: string | null; message: string };

function findItem(
  cells: Record<ColumnKey, string>,
  catalog: Catalog,
): CatalogItem | Problem {
  const number = cells.item.trim();
  if (!number) return { column: "item", message: "Name the item" };
  let found = catalog.byNumber.get(keyOf(number)) ?? [];
  if (cells.kind) {
    found = found.filter((item) => item.kind === keyOf(cells.kind));
  }
  if (found.length === 0) {
    return { column: "item", message: `No item has the number ${number}` };
  }
  if (cells.revision) {
    const revision = keyOf(cells.revision);
    found = found.filter((item) => keyOf(item.revision) === revision);
    if (found.length === 0) {
      return {
        column: "revision",
        message: `${number} has no revision ${cells.revision}`,
      };
    }
  } else {
    found = found.filter((item) => item.isCurrentRevision);
  }
  const [item, ...others] = found;
  if (!item) {
    return {
      column: "revision",
      message: `${number} has no current revision; name one`,
    };
  }
  if (others.length > 0) {
    return {
      column: "kind",
      message: `Several items have the number ${number}; add a kind column`,
    };
  }
  return item;
}

const isProblem = (value: object): value is Problem => "message" in value;

/** A typed quantity in the item's own unit, or why it can't be. */
function convert(
  typed: string,
  unitCode: string,
  item: CatalogItem,
  catalog: Catalog,
):
  | Pick<
      OpeningRow,
      "quantity" | "enteredQuantity" | "enteredUnitId" | "conversionFactor"
    >
  | Problem {
  if (/^-\d/.test(typed)) {
    return { column: "quantity", message: "Write a number above zero" };
  }
  if (!isDecimalString(typed) || !/^\d{1,12}(\.\d+)?$/.test(typed)) {
    return {
      column: "quantity",
      message: "Write a number with a point for decimals, like 1250.5",
    };
  }
  if (compareDecimal(typed, "0") <= 0) {
    return { column: "quantity", message: "Write a number above zero" };
  }
  const unit = unitCode
    ? catalog.unitByCode.get(unitCodeKey(unitCode))
    : { id: item.unitId, code: item.unitCode, decimals: item.unitDecimals };
  if (!unit) {
    return { column: "unit", message: `No unit has the code ${unitCode}` };
  }
  if (decimalPlaces(typed) > unit.decimals) {
    return {
      column: "quantity",
      message: `A quantity in ${unit.code} has at most ${unit.decimals} decimal places`,
    };
  }
  if (unit.id === item.unitId) {
    return {
      quantity: typed,
      enteredQuantity: null,
      enteredUnitId: null,
      conversionFactor: "1",
    };
  }
  const path = conversionPath(unit.id, item.unitId, catalog.conversions);
  if (!path) {
    return {
      column: "unit",
      message: `There is no conversion from ${unit.code} to ${item.unitCode}, the unit of ${stockItemLabel(item)}`,
    };
  }
  const quantity = scaleByFactors(typed, path);
  if (
    item.unitDimension === "count" &&
    decimalPlaces(quantity) > item.unitDecimals
  ) {
    return {
      column: "quantity",
      message: `${typed} ${unit.code} is ${quantity} ${item.unitCode}, which is not a whole quantity`,
    };
  }
  if (compareDecimal(quantity, "0") <= 0) {
    return { column: "quantity", message: "Too small for the item's unit" };
  }
  return {
    quantity,
    enteredQuantity: typed,
    enteredUnitId: unit.id,
    conversionFactor: scaleByFactors("1", path, 12),
  };
}

function lotProblems(
  item: CatalogItem,
  cells: Record<ColumnKey, string>,
  quantity: string | null,
): Problem[] {
  const label = stockItemLabel(item);
  if (!isTracked(item)) {
    return cells.lot || cells.expires_on
      ? [
          {
            column: cells.lot ? "lot" : "expires_on",
            message: `${label} is not tracked by batch or serial number`,
          },
        ]
      : [];
  }
  const problems: Problem[] = [];
  const serial = item.tracking === "serial";
  if (!cells.lot) {
    problems.push({
      column: "lot",
      message: serial
        ? `Name the serial number of ${label}`
        : `Name the batch of ${label}`,
    });
  } else if (cells.lot.length > MAX_LOT_NUMBER) {
    problems.push({
      column: "lot",
      message: `At most ${MAX_LOT_NUMBER} characters`,
    });
  }
  if (cells.expires_on && !isCalendarDay(cells.expires_on)) {
    problems.push({
      column: "expires_on",
      message: "Write the date as YYYY-MM-DD",
    });
  }
  if (serial && quantity !== null && compareDecimal(quantity, "1") !== 0) {
    problems.push({
      column: "quantity",
      message: "A serial number is one piece; give each its own row",
    });
  }
  return problems;
}

function checkRow(
  cells: Record<ColumnKey, string>,
  catalog: Catalog,
  placed: Set<string>,
):
  | { ok: true; action: "create"; value: OpeningRow }
  | { ok: false; problems: Problem[] } {
  const problems: Problem[] = [];
  const item = findItem(cells, catalog);
  if (isProblem(item)) return { ok: false, problems: [item] };
  const notStocked = notStockedProblem(item);
  if (notStocked) {
    problems.push({ column: "item", message: notStocked.message });
  }
  const onlySite = catalog.sites.length === 1 ? catalog.sites[0] : undefined;
  const site = cells.site ? catalog.siteByKey.get(keyOf(cells.site)) : onlySite;
  if (!site) {
    problems.push({
      column: "site",
      message: cells.site ? `No site is called ${cells.site}` : "Name the site",
    });
  }
  const bin = cells.location
    ? catalog.binByCode.get(keyOf(cells.location))
    : null;
  if (bin === undefined) {
    problems.push({
      column: "location",
      message: `No stock location has the code ${cells.location}`,
    });
  } else if (bin && site && bin.siteId !== site.id) {
    problems.push({
      column: "location",
      message: `${bin.code} belongs to another site`,
    });
  } else if (bin && !bin.active) {
    problems.push({
      column: "location",
      message: `${bin.code} is turned off; it takes no new stock`,
    });
  }
  const converted = convert(cells.quantity, cells.unit, item, catalog);
  if (isProblem(converted)) problems.push(converted);
  problems.push(
    ...lotProblems(
      item,
      cells,
      isProblem(converted) ? null : converted.quantity,
    ),
  );
  if (cells.note.length > 2_000) {
    problems.push({ column: "note", message: "At most 2000 characters" });
  }
  if (site && bin !== undefined) {
    const lot = isTracked(item) ? keyOf(cells.lot) : "";
    const place =
      item.tracking === "serial"
        ? `${item.id}|${lot}`
        : `${item.id}|${site.id}|${bin?.id ?? ""}|${lot}`;
    if (placed.has(place) && (lot || !isTracked(item))) {
      problems.push({
        column: lot ? "lot" : null,
        message:
          item.tracking === "serial"
            ? `Serial number ${cells.lot} is on an earlier row`
            : `${stockItemLabel(item)}${lot ? `, batch ${cells.lot},` : ""} is in this place on an earlier row; put the total on one row`,
      });
    }
    placed.add(place);
  }
  if (problems.length > 0 || !site || isProblem(converted)) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    action: "create",
    value: {
      item,
      siteId: site.id,
      binId: bin?.id ?? null,
      ...converted,
      lot: isTracked(item) ? cells.lot : null,
      expiresOn: cells.expires_on || null,
      note: cells.note || null,
    },
  };
}

type OpeningBatch = { siteId: string; rows: OpeningRow[]; hash: string };

const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The documents a file becomes: per site, in an order the file can't change,
 * so the same rows always give the same hashes.
 */
export function openingBatches(rows: readonly OpeningRow[]): OpeningBatch[] {
  const bySite = new Map<string, OpeningRow[]>();
  for (const row of rows) {
    bySite.set(row.siteId, [...(bySite.get(row.siteId) ?? []), row]);
  }
  return [...bySite]
    .sort(([a], [b]) => byCodeUnits(a, b))
    .flatMap(([siteId, siteRows]) => {
      const sorted = [...siteRows].sort(
        (a, b) =>
          byCodeUnits(a.item.id, b.item.id) ||
          byCodeUnits(a.binId ?? "", b.binId ?? "") ||
          byCodeUnits(keyOf(a.lot ?? ""), keyOf(b.lot ?? "")),
      );
      const content = createHash("sha256");
      content.update(siteId);
      for (const row of sorted) {
        content.update(
          `\n${row.item.id}|${row.binId ?? ""}|${scaleByFactors(row.quantity, [])}${row.lot ? `|${keyOf(row.lot)}|${row.expiresOn ?? ""}` : ""}`,
        );
      }
      const site = content.digest("hex");
      const batches: OpeningBatch[] = [];
      for (let at = 0; at < sorted.length; at += LINES_PER_DOCUMENT) {
        batches.push({
          siteId,
          rows: sorted.slice(at, at + LINES_PER_DOCUMENT),
          hash: createHash("sha256")
            .update(`${site}:${at / LINES_PER_DOCUMENT}`)
            .digest("hex"),
        });
      }
      return batches;
    });
}

/** Numbers of the live documents that hold the same rows already. */
async function importedAs(
  executor: Executor,
  workspaceId: string,
  hashes: readonly string[],
): Promise<string[]> {
  if (hashes.length === 0) return [];
  const rows = await executor
    .select({ number: inventoryDocumentTable.number })
    .from(inventoryDocumentTable)
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, workspaceId),
        inArray(inventoryDocumentTable.importHash, [...hashes]),
        ne(inventoryDocumentTable.status, "voided"),
      ),
    )
    .orderBy(inventoryDocumentTable.createdAt);
  return rows.map((row) => row.number);
}

const repeated = (numbers: readonly string[]) =>
  `This file was imported already, as ${numbers.slice(0, 3).join(", ")}${numbers.length > 3 ? "…" : ""}. Void ${numbers.length > 1 ? "those documents" : "that document"} first to import it again.`;

/** Opening stock on top of stock that is there already is worth a question. */
async function alreadyStocked(
  executor: Executor,
  workspaceId: string,
  rows: readonly OpeningRow[],
): Promise<PostingProblem[]> {
  const itemIds = [...new Set(rows.map((row) => row.item.id))];
  if (itemIds.length === 0) return [];
  const balances = await executor
    .select({
      itemId: inventoryBalanceTable.itemId,
      siteId: inventoryBalanceTable.siteId,
    })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, workspaceId),
        inArray(inventoryBalanceTable.itemId, itemIds),
        ne(inventoryBalanceTable.onHand, "0"),
      ),
    );
  const known = new Set(balances.map((row) => `${row.itemId}|${row.siteId}`));
  const labels = [
    ...new Set(
      rows
        .filter((row) => known.has(`${row.item.id}|${row.siteId}`))
        .map((row) => stockItemLabel(row.item)),
    ),
  ];
  if (labels.length === 0) return [];
  const shown = labels.slice(0, 5).join(", ");
  return [
    {
      code: "opening_stock_exists",
      severity: "warn",
      message: `${labels.length} ${labels.length === 1 ? "item has" : "items have"} stock already (${shown}${labels.length > 5 ? "…" : ""}). The file is added to it, not put in its place.`,
      values: { count: labels.length, items: shown },
    },
  ];
}

/** The lots the rows name that are there already, and why others can't be. */
async function lotsOf(
  executor: Executor,
  workspaceId: string,
  rows: readonly OpeningRow[],
) {
  const tracked = new Map<string, OpeningRow[]>();
  for (const row of rows) {
    if (!row.lot) continue;
    tracked.set(row.item.id, [...(tracked.get(row.item.id) ?? []), row]);
  }
  const ids = [...tracked.keys()];
  const rules = await loadItemLotRules(executor, workspaceId, ids);
  const properties = await loadLotProperties(executor, ids);
  const lotIds = new Map<OpeningRow, string>();
  const problems: PostingProblem[] = [];
  for (const [itemId, own] of tracked) {
    const known = await findLotsByNumber(
      executor,
      itemId,
      own.flatMap((row) => row.lot ?? []),
    );
    const checked = new Set<string>();
    for (const row of own) {
      const number = keyOf(row.lot ?? "");
      const lot = known.get(number);
      const itemRules = rules.get(itemId);
      if (lot) lotIds.set(row, lot.id);
      if (lot || !itemRules || checked.has(number)) continue;
      checked.add(number);
      problems.push(
        ...newLotProblems(row.item, itemRules, properties.get(itemId) ?? [], {
          number: row.lot,
          expiresOn: row.expiresOn,
        }),
      );
    }
  }
  return { lotIds, problems };
}

/** Every check a posting would make, without writing. */
async function problemsOf(
  executor: Executor,
  input: { workspaceId: string; userId: string; postingDate: string },
  rows: readonly OpeningRow[],
): Promise<PostingProblem[]> {
  const date = postingDateProblem(
    input.postingDate,
    await workspaceToday(input.workspaceId, executor),
  );
  const lots = await lotsOf(executor, input.workspaceId, rows);
  return checkStock(executor, {
    ...input,
    shortStock: "refuse",
    problems: [
      ...(date ? [date] : []),
      ...(await alreadyStocked(executor, input.workspaceId, rows)),
      ...lots.problems,
    ],
    entries: rows.map((row) => ({
      itemId: row.item.id,
      siteId: row.siteId,
      binId: row.binId,
      lotId: lots.lotIds.get(row) ?? null,
      newLot: lots.lotIds.has(row) ? undefined : (row.lot ?? undefined),
      quantity: row.quantity,
      entryType: "receipt" as const,
    })),
  });
}

const toLine = (row: OpeningRow, position: number): NewLineRow => ({
  itemId: row.item.id,
  quantity: row.quantity,
  enteredQuantity: row.enteredQuantity,
  enteredUnitId: row.enteredUnitId,
  conversionFactor: row.conversionFactor,
  toBinId: row.binId,
  note: row.note,
  position,
  // The number becomes a lot when the receipt posts.
  lots: row.lot
    ? [
        {
          lotId: null,
          lotNumber: row.lot,
          quantity: row.quantity,
          expiresOn: row.expiresOn,
        },
      ]
    : [],
});

export type OpeningDocument = { id: string; number: string };
export type OpeningReport = RecordImportReport & {
  warnings: PostingProblem[];
  documents: OpeningDocument[];
};

export async function importOpeningStock(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
  fileName?: string;
  postingDate?: string;
  idempotencyKey?: string;
  acknowledgedWarnings?: string[];
}): Promise<OpeningReport> {
  const { workspaceId, userId } = input;
  const placed = new Set<string>();
  const rows: OpeningRow[] = [];
  // The shared import reads and checks the file; posting is this file's.
  const report = await runRecordImport<ColumnKey, OpeningRow, Catalog>(
    {
      columns: COLUMNS,
      maxRows: MAX_OPENING_ROWS,
      prepare: loadCatalog,
      check: (cells, catalog) => {
        const result = checkRow(cells, catalog, placed);
        if (result.ok) rows.push(result.value);
        return result;
      },
      commit: async () => ({ created: 0, updated: 0 }),
    },
    { workspaceId, csv: input.csv, dryRun: true },
  );
  const dryRun = input.dryRun ?? false;
  const answer: OpeningReport = {
    ...report,
    dryRun,
    warnings: [],
    documents: [],
  };
  if (report.problems.length > 0) return answer;
  const batches = openingBatches(rows);
  const hashes = batches.map((batch) => batch.hash);
  const refuse = (message: string): OpeningReport => ({
    ...answer,
    problems: [{ row: 0, column: null, message }],
  });
  if (dryRun) {
    const earlier = await importedAs(db, workspaceId, hashes);
    if (earlier.length > 0) return refuse(repeated(earlier));
  }
  const postingDate = input.postingDate ?? (await workspaceToday(workspaceId));
  const problems = await problemsOf(
    db,
    { workspaceId, userId, postingDate },
    rows,
  );
  const blocks = problems.filter((problem) => problem.severity === "block");
  if (blocks.length > 0) {
    return {
      ...answer,
      problems: blocks
        .slice(0, 200)
        .map(({ message }) => ({ row: 0, column: null, message })),
    };
  }
  answer.warnings = problems;
  if (dryRun) return answer;

  const acknowledgedWarnings = input.acknowledgedWarnings ?? [];
  try {
    const { result, replayed } = await withSafePosting(
      {
        workspaceId,
        userId,
        scope: "inventory.opening_import",
        recordType: STOCK_DOCUMENT_RECORD_TYPE,
        recordId: "opening-import",
        idempotencyKey: input.idempotencyKey,
        lock: async () => ({}),
      },
      async (_row, context) => {
        const { tx } = context;
        // Inside the posting, so a request sent twice with one key gets the
        // first one's answer instead of "imported already".
        const earlier = await importedAs(tx, workspaceId, hashes);
        if (earlier.length > 0) return { documents: [], earlier };
        assertPreflight(
          await problemsOf(tx, { workspaceId, userId, postingDate }, rows),
          acknowledgedWarnings,
        );
        const documents: OpeningDocument[] = [];
        for (const batch of batches) {
          const { document, lines } = await insertDocument(
            tx,
            {
              workspaceId,
              userId,
              kind: "receipt",
              siteId: batch.siteId,
              purpose: "opening_stock",
              reference: input.fileName?.slice(0, 200) ?? null,
              importHash: batch.hash,
            },
            batch.rows.map(toLine),
          );
          await postLocked(context, {
            document,
            lines,
            userId,
            postingDate,
            acknowledgedWarnings,
          });
          documents.push({ id: document.id, number: document.number });
        }
        return { documents, earlier: [] as string[] };
      },
    );
    if (result.earlier.length > 0) return refuse(repeated(result.earlier));
    return {
      ...answer,
      committed: true,
      created: replayed ? 0 : rows.length,
      documents: result.documents,
    };
  } catch (error) {
    // Two people importing the same file at once: the index lets one in.
    if (isRepeatedImport(error)) {
      return refuse(repeated(await importedAs(db, workspaceId, hashes)));
    }
    throw error;
  }
}

function isRepeatedImport(error: unknown): boolean {
  if (error instanceof HTTPException) return false;
  for (
    let current = error as {
      code?: string;
      constraint?: string;
      cause?: unknown;
    } | null;
    current;
    current = current.cause as typeof current
  ) {
    if (
      current.code === "23505" &&
      current.constraint === "inventory_document_import_unique"
    ) {
      return true;
    }
  }
  return false;
}
