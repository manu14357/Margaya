import { isDecimalString } from "@margaya/apps";
import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryCountLineTable,
  inventoryLocationTable,
  itemTable,
  lotTable,
  registerItemTable,
} from "../database/schema";
import {
  type Executor,
  loadStockItems,
  type StockItem,
} from "../inventory/catalog";
import { notStockedProblem } from "../inventory/ledger";
import { recordEvent } from "../inventory/platform";
import { STOCK_COUNT_RECORD_TYPE } from "../inventory/types";
import { isTracked } from "../lot/service";
import {
  type CellProblem,
  CodedError,
  cellProblem,
  type ImportColumn,
  ImportRowError,
  parseImportTable,
  type RecordImportDefinition,
  runRecordImport,
  thrownProblem,
} from "../record-import";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { maySeeExpected, type StockViewer } from "./access";
import { announceCount } from "./announce";
import { allLines, type CountRow, loadCount } from "./queries";
import {
  addFoundLine,
  checkedResult,
  countForEntry,
  expectedAt,
  isSameResult,
} from "./results";
import { scopeBinIds, scopeRefusal } from "./scope";
import { COUNT_NOT_OPEN, MAX_IMPORT_ROWS } from "./types";

// A count as a spreadsheet: export, fill in "counted", import. The expected
// columns exist only in a file for someone who may see them, so a blind
// count's file says nothing a counter shouldn't know. The import never reads
// them back.

const COLUMNS = [
  "bin",
  "item",
  "revision",
  "name",
  "lot",
  "unit",
  "counted",
  "note",
];
const EXPECTED_COLUMNS = ["expected", "difference"];

export async function exportCount(
  workspaceId: string,
  countId: string,
  viewer: StockViewer,
) {
  const count = await loadCount(db, workspaceId, countId);
  const visible = maySeeExpected(count, viewer);
  let csv =
    CSV_BOM + csvLine(visible ? [...COLUMNS, ...EXPECTED_COLUMNS] : COLUMNS);
  for (const line of await allLines(count, visible)) {
    const row = [
      line.bin?.code ?? "",
      line.item.number,
      line.item.revision,
      line.item.name,
      line.lot?.number ?? "",
      line.item.unit,
      line.countedQuantity,
      line.note,
    ];
    csv += csvLine(
      visible
        ? [
            ...row,
            line.expectedQuantity ?? line.systemQuantity,
            // As a number: a minus sign in text gets a guarding apostrophe.
            line.difference === null ? null : Number(line.difference),
          ]
        : row,
    );
  }
  return { csv, fileName: `${count.number}.csv` };
}

type Key = "bin" | "item" | "revision" | "lot" | "counted" | "note";
type ImportRow = {
  itemId: string;
  binId: string | null;
  lotId: string | null;
  quantity: string;
  /** Undefined when the file has no note column: notes stay. */
  note: string | null | undefined;
};

const key = (itemId: string, binKey: string) => `${itemId}|${binKey}`;
const lineKey = (itemId: string, binKey: string, lotKey: string) =>
  `${itemId}|${binKey}|${lotKey}`;
const ROWS = 1_000;

type ImportContext = {
  bins: Map<string, string>;
  /** Revisions by item number (lower case). */
  items: Map<string, StockItem[]>;
  current: Set<string>;
  lines: Map<string, { countedQuantity: string | null; note: string | null }>;
  /** Lots the file names, by `item|number` in lower case. */
  lots: Map<string, string>;
  /** Items the count lists in a bin: they settle which revision is meant. */
  listed: Set<string>;
  scopeBins: Set<string> | null;
};

async function loadAll(
  executor: Executor,
  workspaceId: string,
  ids: readonly string[],
) {
  const loaded = new Map<string, StockItem>();
  for (let at = 0; at < ids.length; at += ROWS) {
    const part = await loadStockItems(
      executor,
      workspaceId,
      ids.slice(at, at + ROWS),
    );
    for (const [id, item] of part) loaded.set(id, item);
  }
  return loaded;
}

async function importContext(
  count: CountRow,
  csvNumbers: readonly string[],
  csvLots: readonly string[],
): Promise<ImportContext> {
  const [bins, lines] = await Promise.all([
    db
      .select({
        id: registerItemTable.id,
        code: sql<string>`lower(${registerItemTable.code})`,
      })
      .from(inventoryLocationTable)
      .innerJoin(
        registerItemTable,
        eq(registerItemTable.id, inventoryLocationTable.registerItemId),
      )
      .where(eq(inventoryLocationTable.siteId, count.siteId)),
    db
      .select({
        itemId: inventoryCountLineTable.itemId,
        binKey: inventoryCountLineTable.binKey,
        lotKey: inventoryCountLineTable.lotKey,
        countedQuantity: inventoryCountLineTable.countedQuantity,
        note: inventoryCountLineTable.note,
      })
      .from(inventoryCountLineTable)
      .where(eq(inventoryCountLineTable.countId, count.id)),
  ]);
  const found: { id: string; current: boolean }[] = [];
  for (let at = 0; at < csvNumbers.length; at += ROWS) {
    found.push(
      ...(await db
        .select({ id: itemTable.id, current: itemTable.isCurrentRevision })
        .from(itemTable)
        .where(
          and(
            eq(itemTable.workspaceId, count.workspaceId),
            inArray(
              sql`lower(${itemTable.number})`,
              csvNumbers.slice(at, at + ROWS),
            ),
          ),
        )),
    );
  }
  const loaded = await loadAll(
    db,
    count.workspaceId,
    found.map((row) => row.id),
  );
  const lots = new Map<string, string>();
  for (let at = 0; at < csvLots.length; at += ROWS) {
    const rows = await db
      .select({
        id: lotTable.id,
        itemId: lotTable.itemId,
        number: lotTable.number,
      })
      .from(lotTable)
      .where(
        and(
          eq(lotTable.workspaceId, count.workspaceId),
          inArray(sql`lower(${lotTable.number})`, csvLots.slice(at, at + ROWS)),
        ),
      );
    for (const lot of rows) {
      lots.set(`${lot.itemId}|${lot.number.toLowerCase()}`, lot.id);
    }
  }
  const items = new Map<string, StockItem[]>();
  for (const item of loaded.values()) {
    const number = item.number.toLowerCase();
    items.set(number, [...(items.get(number) ?? []), item]);
  }
  return {
    bins: new Map(bins.map((bin) => [bin.code, bin.id])),
    items,
    current: new Set(found.filter((row) => row.current).map((row) => row.id)),
    lines: new Map(
      lines.map(
        (line) =>
          [lineKey(line.itemId, line.binKey, line.lotKey), line] as const,
      ),
    ),
    lots,
    listed: new Set(lines.map((line) => key(line.itemId, line.binKey))),
    scopeBins: await scopeBinIds(db, count.workspaceId, count.scope),
  };
}

/**
 * The revision a row means: the one it names; without one, the revision the
 * count lists in that bin, else the current one.
 */
function revisionOf(
  context: ImportContext,
  number: string,
  revision: string,
  binKey: string,
  namesRevision: boolean,
): StockItem | CellProblem {
  const items = context.items.get(number.toLowerCase()) ?? [];
  if (items.length === 0) {
    return cellProblem("item", "not_found", { value: number });
  }
  if (namesRevision && revision) {
    return (
      items.find(
        (item) => item.revision.toLowerCase() === revision.toLowerCase(),
      ) ?? cellProblem("revision", "revision_unknown", { number, revision })
    );
  }
  const listed = items.filter((item) =>
    context.listed.has(key(item.id, binKey)),
  );
  if (listed.length === 1 && listed[0]) return listed[0];
  const unclear = cellProblem("revision", "revision_needed", { number });
  if (listed.length > 1) return unclear;
  return (
    items.find((item) => context.current.has(item.id)) ??
    (items.length === 1 && items[0] ? items[0] : unclear)
  );
}

export const IMPORT_COLUMNS: readonly ImportColumn<Key>[] = [
  { key: "bin", aliases: ["location", "bin_code"] },
  { key: "item", aliases: ["item_number", "number", "part"], required: true },
  { key: "revision", aliases: ["rev"] },
  {
    key: "lot",
    aliases: ["lot_number", "batch", "batch_number", "serial", "serial_number"],
  },
  {
    key: "counted",
    decimal: true,
    aliases: ["quantity", "count"],
    required: true,
  },
  { key: "note", aliases: ["notes", "comment"] },
];

export async function importCount(input: {
  workspaceId: string;
  countId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
  countedAt?: string;
}) {
  const { workspaceId, countId } = input;
  const count = await loadCount(db, workspaceId, countId);
  if (count.status !== "counting") {
    throw new HTTPException(409, { message: COUNT_NOT_OPEN });
  }
  let countedAt = input.countedAt ? new Date(input.countedAt) : null;
  if (countedAt) {
    const start = count.snapshotAt;
    // Clocks differ a little, and a form may send whole minutes.
    if (start && countedAt < start) {
      if (start.getTime() - countedAt.getTime() < 60_000) countedAt = start;
    }
    if (start && countedAt < start) {
      throw new HTTPException(400, {
        message: "The count started after that time",
      });
    }
    if (countedAt.getTime() > Date.now() + 60_000) {
      throw new HTTPException(400, {
        message: "The time of counting can't be in the future",
      });
    }
  }
  const definition: RecordImportDefinition<Key, ImportRow, ImportContext> = {
    columns: IMPORT_COLUMNS,
    maxRows: MAX_IMPORT_ROWS,
    rowKey: (cells) =>
      [cells.bin, cells.item, cells.revision, cells.lot]
        .map((cell) => cell.trim())
        .join("|"),
    prepare: () => {
      const { rows } = parseImportTable(
        input.csv,
        IMPORT_COLUMNS,
        MAX_IMPORT_ROWS,
      );
      const named = (column: Key) => [
        ...new Set(rows.map(({ cells }) => cells[column].trim().toLowerCase())),
      ];
      return importContext(count, named("item"), named("lot").filter(Boolean));
    },
    check: (cells, context, present) => {
      const problems: CellProblem[] = [];
      const binId = cells.bin
        ? (context.bins.get(cells.bin.toLowerCase()) ?? null)
        : null;
      if (cells.bin && !binId) {
        problems.push(cellProblem("bin", "not_found", { value: cells.bin }));
      }
      const item = cells.item
        ? revisionOf(
            context,
            cells.item,
            cells.revision,
            binId ?? "",
            present.has("revision"),
          )
        : cellProblem("item", "required");
      if ("code" in item) problems.push(item);
      // "Not counted" is an empty cell; only a number is a result.
      const counted = cells.counted.replace(/\s/g, "");
      let quantity = "0";
      if (counted) {
        if (!isDecimalString(counted) || counted.startsWith("-")) {
          problems.push(cellProblem("counted", "zero_or_more"));
        } else if (!("code" in item)) {
          try {
            quantity = checkedResult(counted, item);
          } catch (error) {
            if (!(error instanceof HTTPException)) throw error;
            problems.push(thrownProblem("counted", error));
          }
        }
      }
      if (cells.note.length > 500) {
        problems.push(cellProblem("note", "too_long", { max: 500 }));
      }
      if (problems.length > 0 || "code" in item) {
        return { ok: false, problems };
      }
      const lotId = cells.lot
        ? (context.lots.get(`${item.id}|${cells.lot.toLowerCase()}`) ?? null)
        : null;
      // An empty result needs no lot: nothing is written for the row.
      const lotProblem = !isTracked(item)
        ? cells.lot && cellProblem("lot", "not_tracked", { item: item.number })
        : !cells.lot
          ? counted && cellProblem("lot", "lot_missing", { item: item.number })
          : !lotId &&
            cellProblem("lot", "lot_unknown", {
              item: item.number,
              lot: cells.lot,
            });
      if (lotProblem) {
        return { ok: false, problems: [lotProblem] };
      }
      const line = context.lines.get(
        lineKey(item.id, binId ?? "", lotId ?? ""),
      );
      const note = present.has("note") ? cells.note || null : undefined;
      const value: ImportRow = {
        itemId: item.id,
        binId,
        lotId,
        quantity,
        note,
      };
      if (!counted) return { ok: true, action: "skip", value };
      if (!line) {
        if (notStockedProblem(item)) {
          return {
            ok: false,
            problems: [
              cellProblem("item", "not_kept_in_stock", { item: item.number }),
            ],
          };
        }
        const refusal = scopeRefusal(
          count.scope,
          context.scopeBins,
          item,
          binId,
          cells.bin,
        );
        return refusal
          ? { ok: false, problems: [thrownProblem("item", refusal)] }
          : { ok: true, action: "create", value };
      }
      const same =
        isSameResult(line.countedQuantity, quantity) &&
        (note === undefined || note === line.note);
      return { ok: true, action: same ? "skip" : "update", value };
    },
    commit: (rows) =>
      db.transaction(async (tx) => {
        const locked = await countForEntry(tx, workspaceId, countId);
        const items = await loadAll(
          tx,
          workspaceId,
          rows.map((row) => row.value.itemId),
        );
        let created = 0;
        let updated = 0;
        // One order for everyone who takes these locks.
        const orderOf = ({ itemId, binId, lotId }: ImportRow) =>
          lineKey(itemId, binId ?? "", lotId ?? "");
        const ordered = [...rows].sort((a, b) =>
          orderOf(a.value) < orderOf(b.value) ? -1 : 1,
        );
        for (const { value, line: fileRow } of ordered) {
          const item = items.get(value.itemId);
          if (!item) {
            throw new ImportRowError(fileRow, new CodedError("invalid"));
          }
          const binKey = value.binId ?? "";
          const lotKey = value.lotId ?? "";
          const [known] = await tx
            .select({ id: inventoryCountLineTable.id })
            .from(inventoryCountLineTable)
            .where(
              and(
                eq(inventoryCountLineTable.countId, countId),
                eq(inventoryCountLineTable.itemId, value.itemId),
                eq(inventoryCountLineTable.binKey, binKey),
                eq(inventoryCountLineTable.lotKey, lotKey),
              ),
            )
            .for("update");
          let lineId = known?.id;
          if (!lineId) {
            try {
              const found = await addFoundLine(
                tx,
                locked,
                item,
                value.binId,
                value.lotId,
              );
              lineId = found.line.id;
            } catch (error) {
              if (!(error instanceof HTTPException)) throw error;
              throw new ImportRowError(fileRow, error);
            }
            created += 1;
          } else {
            updated += 1;
          }
          await tx
            .update(inventoryCountLineTable)
            .set({
              countedQuantity: value.quantity,
              expectedQuantity: await expectedAt(
                tx,
                {
                  itemId: value.itemId,
                  siteId: locked.siteId,
                  binKey,
                  lotKey,
                },
                countedAt,
              ),
              countedBy: input.userId,
              countedAt: countedAt ?? new Date(),
              ...(value.note === undefined ? {} : { note: value.note }),
            })
            .where(eq(inventoryCountLineTable.id, lineId));
        }
        if (rows.length > 0) {
          await recordEvent(tx, {
            workspaceId,
            recordType: STOCK_COUNT_RECORD_TYPE,
            recordId: countId,
            action: "results_imported",
            actorId: input.userId,
            changes: { rows: rows.length },
          });
        }
        return { created, updated };
      }),
  };
  const report = await runRecordImport(definition, {
    workspaceId,
    csv: input.csv,
    dryRun: input.dryRun,
  });
  if (report.committed) announceCount(workspaceId, countId);
  return report;
}
