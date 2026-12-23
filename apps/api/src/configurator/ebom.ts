import {
  addDecimal,
  compareDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type EngineeringBomAction,
  engineeringBomLineTable,
  engineeringBomTable,
  type ItemMethodLineType,
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
  unitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { ItemRow } from "../item/items";
import { defaultMethodOf, quantityPer } from "../item-method/explode";
import { addLine } from "../item-method/lines";
import { createMethod, deleteMethod } from "../item-method/methods";
import { CONFIGURATOR_EVENTS, MAX_EBOM_LINES, MAX_TEXT } from "./types";

// The engineering BOM: what the design consists of, apart from how it is
// made. Each line says how the manufacturing BOM takes it: as it is, as a
// phantom (its own EBOM lines instead) or not at all, and optionally as
// another line type (make or buy). "Build manufacturing BOM" writes a new
// draft make method from it through the normal method writes, so every
// check of a BOM line applies. A change to the EBOM after that flags the
// manufacturing BOM for review until someone looks at the compare.

type Executor = Pick<typeof db, "select">;

const MAX_PHANTOM_DEPTH = 10;

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

function positive(value: string) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 1e11) {
    bad("quantity: a number above zero");
  }
  return roundDecimal(String(value).trim(), 6);
}

async function loadHead(executor: Executor, itemId: string) {
  const [row] = await executor
    .select()
    .from(engineeringBomTable)
    .where(eq(engineeringBomTable.itemId, itemId))
    .limit(1);
  return row ?? null;
}

async function linesOf(executor: Executor, itemIds: readonly string[]) {
  if (itemIds.length === 0) return [];
  return executor
    .select({
      id: engineeringBomLineTable.id,
      itemId: engineeringBomLineTable.itemId,
      componentItemId: engineeringBomLineTable.componentItemId,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      supply: itemTable.supply,
      unitCode: unitTable.code,
      quantity: engineeringBomLineTable.quantity,
      reference: engineeringBomLineTable.reference,
      note: engineeringBomLineTable.note,
      mbomAction: engineeringBomLineTable.mbomAction,
      lineType: engineeringBomLineTable.lineType,
      position: engineeringBomLineTable.position,
    })
    .from(engineeringBomLineTable)
    .innerJoin(
      itemTable,
      eq(itemTable.id, engineeringBomLineTable.componentItemId),
    )
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(inArray(engineeringBomLineTable.itemId, [...itemIds]))
    .orderBy(
      asc(engineeringBomLineTable.position),
      asc(engineeringBomLineTable.createdAt),
    );
}

type FlatLine = {
  componentItemId: string;
  number: string;
  name: string;
  unitCode: string;
  quantity: string;
  lineType: ItemMethodLineType | null;
};

/**
 * The EBOM as the manufacturing BOM takes it: phantoms replaced by their
 * own EBOM lines (multiplied, as deep as 10 levels), lines left out gone,
 * the same component and line type added together.
 */
export async function flattenEbom(executor: Executor, itemId: string) {
  const warnings: string[] = [];
  const out = new Map<string, FlatLine>();
  const walk = async (
    parentId: string,
    factor: string,
    path: readonly string[],
  ) => {
    const lines = await linesOf(executor, [parentId]);
    for (const line of lines) {
      if (line.mbomAction === "leave_out") continue;
      const quantity = multiplyDecimal(line.quantity, factor);
      if (line.mbomAction === "phantom") {
        if (
          path.includes(line.componentItemId) ||
          path.length >= MAX_PHANTOM_DEPTH
        ) {
          warnings.push(
            `${line.number}: its phantom lines go round in a loop or too deep`,
          );
          continue;
        }
        const inner = await linesOf(executor, [line.componentItemId]);
        if (inner.length > 0) {
          await walk(line.componentItemId, quantity, [
            ...path,
            line.componentItemId,
          ]);
          continue;
        }
        warnings.push(
          `${line.number} is a phantom without an engineering BOM, so it stays as a line`,
        );
      }
      const key = `${line.componentItemId}|${line.lineType ?? ""}`;
      const before = out.get(key);
      out.set(key, {
        componentItemId: line.componentItemId,
        number: line.number,
        name: line.name,
        unitCode: line.unitCode,
        quantity: before ? addDecimal(before.quantity, quantity) : quantity,
        lineType: line.lineType,
      });
    }
  };
  await walk(itemId, "1", [itemId]);
  return { lines: [...out.values()], warnings };
}

/**
 * The make method a compare reads: the one built from the EBOM while it is
 * still a draft, else the active one, else the newest draft.
 */
async function mbomLines(
  executor: Executor,
  itemId: string,
  builtId: string | null,
) {
  const [built] = builtId
    ? await executor
        .select({
          id: itemMethodTable.id,
          version: itemMethodTable.version,
          status: itemMethodTable.status,
        })
        .from(itemMethodTable)
        .where(
          and(
            eq(itemMethodTable.id, builtId),
            eq(itemMethodTable.status, "draft"),
          ),
        )
        .limit(1)
    : [];
  const method =
    built ?? (await defaultMethodOf(itemId, executor as typeof db));
  if (!method) return { method: null, lines: new Map<string, string>() };
  const rows = await executor
    .select({
      componentItemId: itemMethodLineTable.componentItemId,
      quantity: itemMethodLineTable.quantity,
      conversionFactor: itemMethodLineTable.conversionFactor,
    })
    .from(itemMethodLineTable)
    .where(eq(itemMethodLineTable.methodId, method.id));
  const lines = new Map<string, string>();
  for (const row of rows) {
    lines.set(
      row.componentItemId,
      addDecimal(lines.get(row.componentItemId) ?? "0", quantityPer(row)),
    );
  }
  return { method, lines };
}

export type CompareRow = {
  componentItemId: string;
  number: string;
  name: string;
  unitCode: string | null;
  ebomQuantity: string | null;
  mbomQuantity: string | null;
  status: "same" | "quantity" | "only_ebom" | "only_mbom";
};

/** Pure: the side-by-side rows of an EBOM and an MBOM, by component. */
export function compareBoms(
  ebom: readonly FlatLine[],
  mbom: ReadonlyMap<string, string>,
  names: ReadonlyMap<
    string,
    { number: string; name: string; unitCode: string | null }
  >,
): CompareRow[] {
  const ebomByItem = new Map<string, { quantity: string; line: FlatLine }>();
  for (const line of ebom) {
    const before = ebomByItem.get(line.componentItemId);
    ebomByItem.set(line.componentItemId, {
      quantity: before
        ? addDecimal(before.quantity, line.quantity)
        : line.quantity,
      line,
    });
  }
  const rows: CompareRow[] = [];
  for (const [itemId, { quantity, line }] of ebomByItem) {
    const made = mbom.get(itemId) ?? null;
    rows.push({
      componentItemId: itemId,
      number: line.number,
      name: line.name,
      unitCode: line.unitCode,
      ebomQuantity: roundDecimal(quantity),
      mbomQuantity: made === null ? null : roundDecimal(made),
      status:
        made === null
          ? "only_ebom"
          : compareDecimal(made, quantity) === 0
            ? "same"
            : "quantity",
    });
  }
  for (const [itemId, quantity] of mbom) {
    if (ebomByItem.has(itemId)) continue;
    const name = names.get(itemId);
    rows.push({
      componentItemId: itemId,
      number: name?.number ?? "",
      name: name?.name ?? "",
      unitCode: name?.unitCode ?? null,
      ebomQuantity: null,
      mbomQuantity: roundDecimal(quantity),
      status: "only_mbom",
    });
  }
  return rows;
}

export async function ebomView(item: ItemRow) {
  const head = await loadHead(db, item.id);
  const lines = head ? await linesOf(db, [item.id]) : [];
  const flat = head
    ? await flattenEbom(db, item.id)
    : { lines: [], warnings: [] };
  const mbom = await mbomLines(db, item.id, head?.mbomMethodId ?? null);
  const extra = [...mbom.lines.keys()].filter(
    (id) => !flat.lines.some((line) => line.componentItemId === id),
  );
  const names = new Map(
    (extra.length
      ? await db
          .select({
            id: itemTable.id,
            number: itemTable.number,
            name: itemTable.name,
            unitCode: unitTable.code,
          })
          .from(itemTable)
          .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
          .where(inArray(itemTable.id, extra))
      : []
    ).map(({ id, ...row }) => [id, row]),
  );
  let built: { version: number; status: string } | null = null;
  if (head?.mbomMethodId) {
    const [row] = await db
      .select({
        version: itemMethodTable.version,
        status: itemMethodTable.status,
      })
      .from(itemMethodTable)
      .where(eq(itemMethodTable.id, head.mbomMethodId))
      .limit(1);
    built = row ?? null;
  }
  return {
    exists: Boolean(head),
    changedAt: head?.changedAt ?? null,
    reviewNeeded: head?.reviewNeeded ?? false,
    reviewedAt: head?.reviewedAt ?? null,
    mbomBuiltAt: head?.mbomBuiltAt ?? null,
    mbomBuilt: built,
    mbomMethod: mbom.method
      ? { version: mbom.method.version, status: mbom.method.status }
      : null,
    lines: lines.map((line) => ({
      ...line,
      quantity: roundDecimal(line.quantity),
    })),
    compare: head ? compareBoms(flat.lines, mbom.lines, names) : [],
    warnings: flat.warnings,
  };
}

async function touched(item: ItemRow, userId: string) {
  // Only an MBOM built before can be out of date.
  await db
    .update(engineeringBomTable)
    .set({
      changedAt: new Date(),
      changedBy: userId,
      reviewNeeded: sql`${engineeringBomTable.mbomBuiltAt} is not null`,
    })
    .where(eq(engineeringBomTable.itemId, item.id));
  await publishEvent(CONFIGURATOR_EVENTS.ebomChanged, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    userId,
  });
}

export type EbomLineInput = {
  componentItemId?: string;
  quantity?: string;
  reference?: string | null;
  note?: string | null;
  mbomAction?: EngineeringBomAction;
  lineType?: ItemMethodLineType | null;
};

const text = (value: string | null | undefined, field: string) => {
  const cleaned = value?.trim() || null;
  if (cleaned && cleaned.length > MAX_TEXT)
    bad(`${field}: at most ${MAX_TEXT} characters`);
  return cleaned;
};

export async function addEbomLine(
  item: ItemRow,
  userId: string,
  input: EbomLineInput,
) {
  if (item.kind === "service") bad("A service has no BOM");
  if (!input.componentItemId) bad("componentItemId: required");
  if (input.componentItemId === item.id)
    bad("componentItemId: an item can't contain itself");
  const [component] = await db
    .select({ id: itemTable.id, kind: itemTable.kind })
    .from(itemTable)
    .where(
      and(
        eq(itemTable.id, input.componentItemId),
        eq(itemTable.workspaceId, item.workspaceId),
      ),
    )
    .limit(1);
  if (!component) bad("componentItemId: item not found");
  if (component.kind === "service")
    bad("componentItemId: a service is not a part of a design");
  const quantity = positive(input.quantity ?? "1");
  await db.transaction(async (tx) => {
    await tx
      .insert(engineeringBomTable)
      .values({
        itemId: item.id,
        workspaceId: item.workspaceId,
        changedBy: userId,
      })
      .onConflictDoNothing();
    const [{ n, last } = { n: 0, last: -1 }] = await tx
      .select({
        n: sql<number>`count(*)::int`,
        last: sql<number>`coalesce(max(${engineeringBomLineTable.position}), -1)::int`,
      })
      .from(engineeringBomLineTable)
      .where(eq(engineeringBomLineTable.itemId, item.id));
    if (n >= MAX_EBOM_LINES) {
      throw new HTTPException(422, {
        message: `An engineering BOM holds at most ${MAX_EBOM_LINES} lines`,
      });
    }
    await tx.insert(engineeringBomLineTable).values({
      workspaceId: item.workspaceId,
      itemId: item.id,
      componentItemId: component.id,
      quantity,
      reference: text(input.reference, "reference"),
      note: text(input.note, "note"),
      mbomAction: input.mbomAction ?? "keep",
      lineType: input.lineType ?? null,
      position: last + 1,
    });
  });
  await touched(item, userId);
}

export async function updateEbomLine(
  item: ItemRow,
  userId: string,
  lineId: string,
  input: EbomLineInput,
) {
  const values: Partial<typeof engineeringBomLineTable.$inferInsert> = {};
  if (input.quantity !== undefined) values.quantity = positive(input.quantity);
  if (input.reference !== undefined)
    values.reference = text(input.reference, "reference");
  if (input.note !== undefined) values.note = text(input.note, "note");
  if (input.mbomAction !== undefined) values.mbomAction = input.mbomAction;
  if (input.lineType !== undefined) values.lineType = input.lineType;
  const where = and(
    eq(engineeringBomLineTable.id, lineId),
    eq(engineeringBomLineTable.itemId, item.id),
  );
  const [line] = await db.select().from(engineeringBomLineTable).where(where);
  if (!line) throw new HTTPException(404, { message: "Line not found" });
  // A save that changes nothing must not ask for a review.
  const same = (key: keyof typeof values) =>
    key === "quantity"
      ? roundDecimal(line.quantity) === roundDecimal(values.quantity ?? "0")
      : line[key] === values[key];
  if ((Object.keys(values) as (keyof typeof values)[]).every(same)) return;
  await db
    .update(engineeringBomLineTable)
    .set({ ...values, updatedAt: new Date() })
    .where(where);
  await touched(item, userId);
}

export async function deleteEbomLine(
  item: ItemRow,
  userId: string,
  lineId: string,
) {
  const [row] = await db
    .delete(engineeringBomLineTable)
    .where(
      and(
        eq(engineeringBomLineTable.id, lineId),
        eq(engineeringBomLineTable.itemId, item.id),
      ),
    )
    .returning({ id: engineeringBomLineTable.id });
  if (!row) throw new HTTPException(404, { message: "Line not found" });
  await touched(item, userId);
}

/** The compare was looked at: the flag goes until the EBOM changes again. */
export async function markMbomReviewed(item: ItemRow, userId: string) {
  const [row] = await db
    .update(engineeringBomTable)
    .set({ reviewNeeded: false, reviewedAt: new Date(), reviewedBy: userId })
    .where(eq(engineeringBomTable.itemId, item.id))
    .returning({ itemId: engineeringBomTable.itemId });
  if (!row)
    throw new HTTPException(404, {
      message: "This item has no engineering BOM",
    });
  await publishEvent(CONFIGURATOR_EVENTS.mbomReviewed, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    userId,
  });
}

/**
 * Writes a new draft make method from the EBOM. Each line goes through the
 * normal BOM line write; one refusal and the draft is removed again.
 */
export async function buildMbom(
  item: ItemRow,
  userId: string,
  acknowledgedWarnings?: string[],
) {
  if (item.supply !== "make") {
    throw new HTTPException(422, {
      message:
        "Only an item that is made (supply Make) has a manufacturing BOM",
    });
  }
  const head = await loadHead(db, item.id);
  if (!head)
    throw new HTTPException(404, {
      message: "This item has no engineering BOM",
    });
  const { lines } = await flattenEbom(db, item.id);
  if (lines.length === 0) {
    throw new HTTPException(422, {
      message: "Every line is left out, so there is nothing to build",
    });
  }
  const method = await createMethod({
    itemId: item.id,
    actorId: userId,
    note: "Built from the engineering BOM",
  });
  try {
    for (const line of lines) {
      await addLine({
        methodId: method.id,
        actorId: userId,
        acknowledgedWarnings,
        line: {
          componentItemId: line.componentItemId,
          quantity: line.quantity,
          lineType: line.lineType,
        },
      });
    }
  } catch (error) {
    await deleteMethod({
      methodId: method.id,
      actorId: userId,
      acknowledgedWarnings,
    }).catch(() => undefined);
    throw error;
  }
  await db
    .update(engineeringBomTable)
    .set({
      mbomMethodId: method.id,
      mbomBuiltAt: new Date(),
      reviewNeeded: false,
      reviewedAt: new Date(),
      reviewedBy: userId,
    })
    .where(eq(engineeringBomTable.itemId, item.id));
  await publishEvent(CONFIGURATOR_EVENTS.mbomBuilt, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    methodId: method.id,
    userId,
  });
  return { methodId: method.id, version: method.version };
}

/** Copies the active make method's lines into an empty EBOM, to start. */
export async function ebomFromMethod(item: ItemRow, userId: string) {
  const head = await loadHead(db, item.id);
  if (head && (await linesOf(db, [item.id])).length > 0) {
    throw new HTTPException(409, {
      message: "The engineering BOM already has lines",
    });
  }
  const method = await defaultMethodOf(item.id);
  if (!method)
    throw new HTTPException(422, {
      message: "This item has no make method to start from",
    });
  const rows = await db
    .select({
      componentItemId: itemMethodLineTable.componentItemId,
      quantity: itemMethodLineTable.quantity,
      conversionFactor: itemMethodLineTable.conversionFactor,
      lineType: itemMethodLineTable.lineType,
      note: itemMethodLineTable.note,
    })
    .from(itemMethodLineTable)
    .where(eq(itemMethodLineTable.methodId, method.id))
    .orderBy(asc(itemMethodLineTable.position));
  await db.transaction(async (tx) => {
    await tx
      .insert(engineeringBomTable)
      .values({
        itemId: item.id,
        workspaceId: item.workspaceId,
        changedBy: userId,
      })
      .onConflictDoNothing();
    if (rows.length > 0) {
      await tx.insert(engineeringBomLineTable).values(
        rows.map((row, position) => ({
          workspaceId: item.workspaceId,
          itemId: item.id,
          componentItemId: row.componentItemId,
          quantity: roundDecimal(quantityPer(row)),
          note: row.note,
          position,
        })),
      );
    }
  });
  await touched(item, userId);
}

/** Items whose EBOM changed after their MBOM was built. */
export async function reviewsNeeded(workspaceId: string) {
  return db
    .select({
      itemId: engineeringBomTable.itemId,
      number: itemTable.number,
      name: itemTable.name,
    })
    .from(engineeringBomTable)
    .innerJoin(itemTable, eq(itemTable.id, engineeringBomTable.itemId))
    .where(
      and(
        eq(engineeringBomTable.workspaceId, workspaceId),
        eq(engineeringBomTable.reviewNeeded, true),
      ),
    )
    .orderBy(asc(itemTable.number));
}
