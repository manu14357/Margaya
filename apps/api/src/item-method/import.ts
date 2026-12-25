import { and, asc, count, eq, inArray, max } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  ITEM_OPERATION_TYPES,
  type ItemOperationType,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemTable,
  unitTable,
  workCenterTable,
} from "../database/schema";
import {
  type CellProblem,
  cellProblem,
  type ImportColumn,
  ImportRowError,
  type RecordImportDefinition,
  runRecordImport,
} from "../record-import";
import { assertNoCycle } from "./cycle";
import { resolveLineType } from "./line-type";
import {
  checkComponentUse,
  loadComponent,
  loadMethodHead,
  positiveDecimal,
  resolveComponentMethod,
  scrapDecimal,
} from "./lines";
import { assertMethodWritable } from "./lock";
import { minutesDecimal } from "./routing";
import { MAX_LINES_PER_METHOD, MAX_OPERATIONS_PER_METHOD } from "./types";
import { withMethodWrite } from "./write";

// BOM lines and routing operations of a draft method from CSV, checked row
// by row with the editor's rules. Nothing is written while a row has a
// problem; then every row is written in one transaction. A row whose
// component (BOM) or operation name (routing) is on the method already
// changes that line, and only in the columns the file has; other rows are
// added at the end. Lines and operations the file leaves out stay.

export const BOM_COLUMNS = [
  {
    key: "component",
    aliases: ["item", "number", "part", "component_number"],
    required: true,
  },
  { key: "revision", aliases: ["rev"] },
  {
    key: "quantity",
    decimal: true,
    aliases: ["qty", "quantity_per"],
    required: true,
  },
  { key: "unit", aliases: ["uom"] },
  { key: "conversion_factor", decimal: true, aliases: ["factor"] },
  { key: "scrap_percent", decimal: true, aliases: ["scrap", "loss_percent"] },
  { key: "operation", aliases: ["used_at", "operation_name"] },
  { key: "note", aliases: ["notes"] },
] as const satisfies readonly ImportColumn<string>[];

export const ROUTING_COLUMNS = [
  { key: "name", aliases: ["operation", "operation_name"], required: true },
  { key: "type" },
  { key: "work_center", aliases: ["workcenter", "machine"] },
  { key: "setup_minutes", decimal: true, aliases: ["setup"] },
  {
    key: "run_minutes",
    decimal: true,
    aliases: ["run", "run_minutes_per_unit"],
  },
  { key: "instruction", aliases: ["instructions", "description"] },
] as const satisfies readonly ImportColumn<string>[];

type BomKey = (typeof BOM_COLUMNS)[number]["key"];
type RoutingKey = (typeof ROUTING_COLUMNS)[number]["key"];

const lower = (value: string | null | undefined) =>
  (value ?? "").trim().toLowerCase();

/** An editor refusal, without the field name its message starts with. */
function refused(column: string, error: unknown): CellProblem {
  if (!(error instanceof HTTPException) || error.status >= 500) throw error;
  return cellProblem(column, "method_refused", {
    reason: error.message.replace(/^\w+: /, ""),
  });
}

/** Only a method that takes writes now is imported into. */
async function writableHead(methodId: string) {
  const head = await loadMethodHead(methodId);
  await db.transaction((tx) => assertMethodWritable(tx, { methodId }));
  return head;
}

function idsBy<T extends { id: string }>(
  rows: readonly T[],
  key: (row: T) => string,
) {
  const map = new Map<string, string[]>();
  for (const row of rows) {
    map.set(key(row), [...(map.get(key(row)) ?? []), row.id]);
  }
  return map;
}

const methodOperations = (methodId: string) =>
  db
    .select({
      id: itemMethodOperationTable.id,
      name: itemMethodOperationTable.name,
    })
    .from(itemMethodOperationTable)
    .where(eq(itemMethodOperationTable.methodId, methodId))
    .orderBy(asc(itemMethodOperationTable.position));

const goneMeanwhile = (line: number, what: string) =>
  new ImportRowError(
    line,
    new HTTPException(409, { message: `The ${what} was deleted meanwhile` }),
  );

// --- BOM --------------------------------------------------------------------

type BomRow = {
  lineId: string | null;
  componentItemId: string;
  set: Partial<typeof itemMethodLineTable.$inferInsert>;
};

type BomContext = {
  head: Awaited<ReturnType<typeof loadMethodHead>>;
  items: Map<string, string[]>;
  units: Map<string, string[]>;
  operations: Map<string, string[]>;
  lines: Map<string, string>;
};

function bomDefinition(
  methodId: string,
  actorId: string,
): RecordImportDefinition<BomKey, BomRow, BomContext> {
  return {
    columns: BOM_COLUMNS,
    maxRows: MAX_LINES_PER_METHOD,
    rowKey: (cells) => `${lower(cells.component)}|${lower(cells.revision)}`,
    prepare: async () => {
      const head = await writableHead(methodId);
      const [items, units, operations, lines] = await Promise.all([
        db
          .select({
            id: itemTable.id,
            number: itemTable.number,
            revision: itemTable.revision,
          })
          .from(itemTable)
          .where(eq(itemTable.workspaceId, head.workspaceId)),
        db
          .select({ id: unitTable.id, code: unitTable.code })
          .from(unitTable)
          .where(eq(unitTable.workspaceId, head.workspaceId)),
        methodOperations(methodId),
        db
          .select({
            id: itemMethodLineTable.id,
            componentItemId: itemMethodLineTable.componentItemId,
          })
          .from(itemMethodLineTable)
          .where(eq(itemMethodLineTable.methodId, methodId))
          .orderBy(asc(itemMethodLineTable.position)),
      ]);
      // "number|revision", and "number|" for any revision of the number.
      const byNumber = new Map<string, string[]>();
      for (const item of items) {
        const keys = new Set([
          `${lower(item.number)}|${lower(item.revision)}`,
          `${lower(item.number)}|`,
        ]);
        for (const key of keys) {
          byNumber.set(key, [...(byNumber.get(key) ?? []), item.id]);
        }
      }
      const firstLine = new Map<string, string>();
      for (const line of lines) {
        if (!firstLine.has(line.componentItemId)) {
          firstLine.set(line.componentItemId, line.id);
        }
      }
      return {
        head,
        items: byNumber,
        units: idsBy(units, (unit) => lower(unit.code)),
        operations: idsBy(operations, (operation) => lower(operation.name)),
        lines: firstLine,
      };
    },
    check: async (cells, context, present) => {
      const problems: CellProblem[] = [];
      const number = cells.component.trim();
      const revision = cells.revision?.trim() ?? "";
      const found = context.items.get(`${lower(number)}|${lower(revision)}`);
      if (!number) {
        problems.push(cellProblem("component", "required"));
      } else if (!found) {
        problems.push(
          revision && context.items.has(`${lower(number)}|`)
            ? cellProblem("revision", "revision_unknown", { number, revision })
            : cellProblem("component", "not_found", { value: number }),
        );
      } else if (found.length > 1) {
        problems.push(cellProblem("revision", "revision_needed", { number }));
      }

      let quantity: string | null = null;
      try {
        quantity = positiveDecimal("quantity", cells.quantity.trim());
      } catch {
        problems.push(cellProblem("quantity", "positive_number"));
      }
      let scrapPercent: string | null = null;
      try {
        scrapPercent = scrapDecimal(cells.scrap_percent?.trim() || null);
      } catch {
        problems.push(cellProblem("scrap_percent", "percent"));
      }

      let unitId: string | null = null;
      const unitCode = cells.unit?.trim() ?? "";
      if (unitCode) {
        unitId = context.units.get(lower(unitCode))?.[0] ?? null;
        if (!unitId) {
          problems.push(cellProblem("unit", "not_found", { value: unitCode }));
        }
      }

      let operationId: string | null = null;
      const operationName = cells.operation?.trim() ?? "";
      if (operationName) {
        operationId = context.operations.get(lower(operationName))?.[0] ?? null;
        if (!operationId) {
          problems.push(
            cellProblem("operation", "operation_unknown", {
              value: operationName,
            }),
          );
        }
      }

      const note = cells.note?.trim() || null;
      if (note && note.length > 2000) {
        problems.push(cellProblem("note", "too_long", { max: 2000 }));
      }

      const componentItemId = found?.length === 1 ? found[0] : undefined;
      if (!componentItemId) return { ok: false, problems };
      let component: Awaited<ReturnType<typeof loadComponent>>;
      try {
        component = await loadComponent(
          context.head.workspaceId,
          componentItemId,
        );
        // An import has nobody to accept a warning: those lines go by hand.
        const warnings = await checkComponentUse(context.head, component);
        for (const warning of warnings) {
          problems.push(
            cellProblem("component", "warning_on_page", {
              reason: warning.message,
            }),
          );
        }
        await db.transaction((tx) =>
          assertNoCycle(tx, context.head.itemId, componentItemId),
        );
      } catch (error) {
        problems.push(refused("component", error));
        return { ok: false, problems };
      }

      // The component's own unit, unless the file names another; then the
      // row says how many of the component's unit one of it holds.
      const lineUnitId = unitId ?? component.unitId;
      let conversionFactor: string | null = null;
      if (lineUnitId !== component.unitId) {
        const factor = cells.conversion_factor?.trim() ?? "";
        if (!factor) {
          problems.push(cellProblem("conversion_factor", "required"));
        } else {
          try {
            conversionFactor = positiveDecimal("conversionFactor", factor, 12);
          } catch {
            problems.push(cellProblem("conversion_factor", "positive_number"));
          }
        }
      }
      if (problems.length > 0 || quantity === null || scrapPercent === null) {
        return { ok: false, problems };
      }

      const lineId = context.lines.get(componentItemId) ?? null;
      const has = (key: BomKey) => !lineId || present.has(key);
      const set: BomRow["set"] = { quantity };
      if (has("unit") || has("conversion_factor")) {
        set.unitId = lineUnitId;
        set.conversionFactor = conversionFactor;
      }
      if (has("scrap_percent")) set.scrapPercent = scrapPercent;
      if (has("operation")) set.operationId = operationId;
      if (has("note")) set.note = note;
      if (!lineId) {
        const lineType = resolveLineType(component.supply, null);
        set.lineType = lineType;
        set.componentMethodId = await resolveComponentMethod(
          context.head,
          component,
          lineType,
          null,
        );
      }
      return {
        ok: true,
        action: lineId ? "update" : "create",
        value: { lineId, componentItemId, set },
      };
    },
    commit: (rows) =>
      withMethodWrite({ methodId, actorId }, async (tx, { method }) => {
        const added = rows.filter(({ value }) => !value.lineId);
        await assertNoCycle(
          tx,
          method.itemId,
          added.map(({ value }) => value.componentItemId),
        );
        const operations = new Set(
          (
            await tx
              .select({ id: itemMethodOperationTable.id })
              .from(itemMethodOperationTable)
              .where(eq(itemMethodOperationTable.methodId, method.id))
          ).map((row) => row.id),
        );
        for (const { line, value } of rows) {
          const operationId = value.set.operationId;
          if (operationId && !operations.has(operationId)) {
            throw goneMeanwhile(line, "operation");
          }
        }
        const [stats] = await tx
          .select({ n: count(), last: max(itemMethodLineTable.position) })
          .from(itemMethodLineTable)
          .where(eq(itemMethodLineTable.methodId, method.id));
        if ((stats?.n ?? 0) + added.length > MAX_LINES_PER_METHOD) {
          throw new HTTPException(422, {
            message: `A method holds at most ${MAX_LINES_PER_METHOD} BOM lines`,
          });
        }
        let position = (stats?.last ?? -1) + 1;
        for (const { line, value } of rows) {
          if (!value.lineId) {
            // The check fills these for every new line.
            const { quantity, lineType, unitId, ...rest } = value.set;
            if (!quantity || !lineType || !unitId) {
              throw new Error("A new BOM line came without its values");
            }
            await tx.insert(itemMethodLineTable).values({
              ...rest,
              quantity,
              lineType,
              unitId,
              workspaceId: method.workspaceId,
              methodId: method.id,
              parentItemId: method.itemId,
              componentItemId: value.componentItemId,
              position,
            });
            position += 1;
            continue;
          }
          const updated = await tx
            .update(itemMethodLineTable)
            .set(value.set)
            .where(
              and(
                eq(itemMethodLineTable.id, value.lineId),
                eq(itemMethodLineTable.methodId, method.id),
              ),
            )
            .returning({ id: itemMethodLineTable.id });
          if (updated.length === 0) throw goneMeanwhile(line, "line");
        }
        return { created: added.length, updated: rows.length - added.length };
      }),
  };
}

// --- routing ----------------------------------------------------------------

type RoutingRow = {
  operationId: string | null;
  set: Partial<typeof itemMethodOperationTable.$inferInsert>;
};

type RoutingContext = {
  centers: Map<string, string[]>;
  operations: Map<string, string[]>;
};

function routingDefinition(
  methodId: string,
  actorId: string,
): RecordImportDefinition<RoutingKey, RoutingRow, RoutingContext> {
  return {
    columns: ROUTING_COLUMNS,
    maxRows: MAX_OPERATIONS_PER_METHOD,
    rowKey: (cells) => lower(cells.name) || null,
    prepare: async () => {
      const head = await writableHead(methodId);
      const [centers, operations] = await Promise.all([
        db
          .select({ id: workCenterTable.id, name: workCenterTable.name })
          .from(workCenterTable)
          .where(eq(workCenterTable.workspaceId, head.workspaceId)),
        methodOperations(methodId),
      ]);
      return {
        centers: idsBy(centers, (center) => lower(center.name)),
        operations: idsBy(operations, (operation) => lower(operation.name)),
      };
    },
    check: (cells, context, present) => {
      const problems: CellProblem[] = [];
      const name = cells.name.trim();
      if (!name) problems.push(cellProblem("name", "required"));
      else if (name.length > 200) {
        problems.push(cellProblem("name", "too_long", { max: 200 }));
      }
      const type = lower(cells.type) || "process";
      if (!(ITEM_OPERATION_TYPES as readonly string[]).includes(type)) {
        problems.push(
          cellProblem("type", "one_of", {
            options: ITEM_OPERATION_TYPES.join(", "),
          }),
        );
      }
      let workCenterId: string | null = null;
      const center = cells.work_center?.trim() ?? "";
      if (center) {
        const found = context.centers.get(lower(center)) ?? [];
        if (found.length === 0) {
          problems.push(
            cellProblem("work_center", "not_found", { value: center }),
          );
        } else if (found.length > 1) {
          problems.push(
            cellProblem("work_center", "method_refused", {
              reason: `Several work centers are called "${center}"; pick one on the page`,
            }),
          );
        } else {
          workCenterId = found[0] ?? null;
        }
      }
      const minutes = (key: "setup_minutes" | "run_minutes", scale: number) => {
        try {
          return minutesDecimal(key, cells[key]?.trim() || "0", scale);
        } catch {
          problems.push(cellProblem(key, "zero_or_more"));
          return "0";
        }
      };
      const setupMinutes = minutes("setup_minutes", 3);
      const runMinutes = minutes("run_minutes", 4);
      const instruction = cells.instruction?.trim() || null;
      if (instruction && instruction.length > 20000) {
        problems.push(cellProblem("instruction", "too_long", { max: 20000 }));
      }
      if (problems.length > 0) return { ok: false, problems };

      const operationId = context.operations.get(lower(name))?.[0] ?? null;
      const has = (key: RoutingKey) => !operationId || present.has(key);
      // The name finds the operation, so an existing one keeps its spelling.
      const set: RoutingRow["set"] = operationId ? {} : { name };
      if (has("type")) set.type = type as ItemOperationType;
      if (has("work_center")) {
        set.workCenterId = workCenterId;
        // A work center from the list replaces typed text.
        if (workCenterId) set.workCenterText = null;
      }
      if (has("setup_minutes")) set.setupMinutes = setupMinutes;
      if (has("run_minutes")) set.runMinutes = runMinutes;
      if (has("instruction")) set.instruction = instruction;
      const action = !operationId
        ? "create"
        : Object.keys(set).length > 0
          ? "update"
          : "skip";
      return { ok: true, action, value: { operationId, set } };
    },
    commit: (rows) =>
      withMethodWrite({ methodId, actorId }, async (tx, { method }) => {
        const centers = [
          ...new Set(
            rows.flatMap(({ value }) =>
              value.set.workCenterId ? [value.set.workCenterId] : [],
            ),
          ),
        ];
        if (centers.length > 0) {
          const kept = await tx
            .select({ id: workCenterTable.id })
            .from(workCenterTable)
            .where(
              and(
                inArray(workCenterTable.id, centers),
                eq(workCenterTable.workspaceId, method.workspaceId),
              ),
            );
          const keptIds = new Set(kept.map((row) => row.id));
          const gone = rows.find(
            ({ value }) =>
              value.set.workCenterId && !keptIds.has(value.set.workCenterId),
          );
          if (gone) throw goneMeanwhile(gone.line, "work center");
        }
        const added = rows.filter(({ value }) => !value.operationId);
        const [stats] = await tx
          .select({ n: count(), last: max(itemMethodOperationTable.position) })
          .from(itemMethodOperationTable)
          .where(eq(itemMethodOperationTable.methodId, method.id));
        if ((stats?.n ?? 0) + added.length > MAX_OPERATIONS_PER_METHOD) {
          throw new HTTPException(422, {
            message: `A method holds at most ${MAX_OPERATIONS_PER_METHOD} operations`,
          });
        }
        let position = (stats?.last ?? -1) + 1;
        for (const { line, value } of rows) {
          if (!value.operationId) {
            await tx.insert(itemMethodOperationTable).values({
              ...value.set,
              name: value.set.name ?? "",
              workspaceId: method.workspaceId,
              methodId: method.id,
              position,
            });
            position += 1;
            continue;
          }
          const updated = await tx
            .update(itemMethodOperationTable)
            .set(value.set)
            .where(
              and(
                eq(itemMethodOperationTable.id, value.operationId),
                eq(itemMethodOperationTable.methodId, method.id),
              ),
            )
            .returning({ id: itemMethodOperationTable.id });
          if (updated.length === 0) throw goneMeanwhile(line, "operation");
        }
        return { created: added.length, updated: rows.length - added.length };
      }),
  };
}

export function importMethodRows(input: {
  kind: "bom" | "routing";
  methodId: string;
  workspaceId: string;
  actorId: string;
  csv: string;
  dryRun?: boolean;
}) {
  const run = {
    workspaceId: input.workspaceId,
    csv: input.csv,
    dryRun: input.dryRun,
    userId: input.actorId,
  };
  return input.kind === "bom"
    ? runRecordImport(bomDefinition(input.methodId, input.actorId), run)
    : runRecordImport(routingDefinition(input.methodId, input.actorId), run);
}
