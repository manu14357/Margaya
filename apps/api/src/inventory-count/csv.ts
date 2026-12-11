import { isDecimalString } from "@margaya/apps";
import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryCountLineTable,
  inventoryLocationTable,
  itemTable,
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
import {
  type ImportColumn,
  parseImportTable,
  type RecordImportDefinition,
  runRecordImport,
} from "../record-import/service";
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

const COLUMNS = ["bin", "item", "revision", "name", "unit", "counted", "note"];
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

type Key = "bin" | "item" | "revision" | "counted" | "note";
type ImportRow = {
  itemId: string;
  binId: string | null;
  quantity: string;
  /** Undefined when the file has no note column: notes stay. */
  note: string | null | undefined;
};

const key = (itemId: string, binKey: string) => `${itemId}|${binKey}`;
const ROWS = 1_000;

type ImportContext = {
  bins: Map<string, string>;
  /** Revisions by item number (lower case). */
  items: Map<string, StockItem[]>;
  current: Set<string>;
  lines: Map<string, { countedQuantity: string | null; note: string | null }>;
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
      lines.map((line) => [key(line.itemId, line.binKey), line] as const),
    ),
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
): StockItem | string {
  const items = context.items.get(number.toLowerCase()) ?? [];
  if (items.length === 0) return "Item not found";
  if (namesRevision && revision) {
    return (
      items.find(
        (item) => item.revision.toLowerCase() === revision.toLowerCase(),
      ) ?? "This item has no such revision"
    );
  }
  const listed = items.filter((item) =>
    context.listed.has(key(item.id, binKey)),
  );
  if (listed.length === 1 && listed[0]) return listed[0];
  if (listed.length > 1) return "Say which revision was counted";
  return (
    items.find((item) => context.current.has(item.id)) ??
    (items.length === 1 && items[0]
      ? items[0]
      : "Say which revision was counted")
  );
}

const IMPORT_COLUMNS: readonly ImportColumn<Key>[] = [
  { key: "bin", aliases: ["location", "bin_code"] },
  { key: "item", aliases: ["item_number", "number", "part"], required: true },
  { key: "revision", aliases: ["rev"] },
  { key: "counted", aliases: ["quantity", "count"], required: true },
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
      [cells.bin, cells.item, cells.revision]
        .map((cell) => cell.trim())
        .join("|"),
    prepare: () =>
      importContext(count, [
        ...new Set(
          parseImportTable(input.csv, IMPORT_COLUMNS, MAX_IMPORT_ROWS).rows.map(
            ({ cells }) => cells.item.toLowerCase(),
          ),
        ),
      ]),
    check: (cells, context, present) => {
      const problems: { column: string | null; message: string }[] = [];
      const binId = cells.bin
        ? (context.bins.get(cells.bin.toLowerCase()) ?? null)
        : null;
      if (cells.bin && !binId) {
        problems.push({
          column: "bin",
          message: "This site has no stock location with that code",
        });
      }
      const item = cells.item
        ? revisionOf(
            context,
            cells.item,
            cells.revision,
            binId ?? "",
            present.has("revision"),
          )
        : "Name the item";
      if (typeof item === "string") {
        problems.push({ column: "item", message: item });
      }
      // "Not counted" is an empty cell; only a number is a result.
      const counted = cells.counted.replace(/\s/g, "");
      let quantity = "0";
      if (counted) {
        if (!isDecimalString(counted) || counted.startsWith("-")) {
          problems.push({
            column: "counted",
            message:
              "Enter a number, zero or more, with a dot for decimals, or leave it empty",
          });
        } else if (typeof item !== "string") {
          try {
            quantity = checkedResult(counted, item);
          } catch (error) {
            if (!(error instanceof HTTPException)) throw error;
            problems.push({ column: "counted", message: error.message });
          }
        }
      }
      if (cells.note.length > 500) {
        problems.push({ column: "note", message: "At most 500 characters" });
      }
      if (problems.length > 0 || typeof item === "string") {
        return { ok: false, problems };
      }
      const line = context.lines.get(key(item.id, binId ?? ""));
      const note = present.has("note") ? cells.note || null : undefined;
      const value: ImportRow = { itemId: item.id, binId, quantity, note };
      if (!counted) return { ok: true, action: "skip", value };
      if (!line) {
        const refusal =
          notStockedProblem(item)?.message ??
          scopeRefusal(count.scope, context.scopeBins, item, binId, cells.bin);
        return refusal
          ? { ok: false, problems: [{ column: "item", message: refusal }] }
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
        const ordered = [...rows].sort((a, b) =>
          key(a.value.itemId, a.value.binId ?? "") <
          key(b.value.itemId, b.value.binId ?? "")
            ? -1
            : 1,
        );
        for (const { value, line: fileRow } of ordered) {
          const item = items.get(value.itemId);
          if (!item) {
            throw new HTTPException(400, {
              message: `Row ${fileRow}: Item not found`,
            });
          }
          const binKey = value.binId ?? "";
          const [known] = await tx
            .select({ id: inventoryCountLineTable.id })
            .from(inventoryCountLineTable)
            .where(
              and(
                eq(inventoryCountLineTable.countId, countId),
                eq(inventoryCountLineTable.itemId, value.itemId),
                eq(inventoryCountLineTable.binKey, binKey),
              ),
            )
            .for("update");
          let lineId = known?.id;
          if (!lineId) {
            try {
              const found = await addFoundLine(tx, locked, item, value.binId);
              lineId = found.line.id;
            } catch (error) {
              if (!(error instanceof HTTPException)) throw error;
              throw new HTTPException(error.status, {
                message: `Row ${fileRow}: ${error.message}`,
              });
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
                { itemId: value.itemId, siteId: locked.siteId, binKey },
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
