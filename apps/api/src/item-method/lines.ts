import {
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, count, eq, max } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  unitTable,
  workspaceTable,
} from "../database/schema";
import { supersessionOf } from "../item/supersession";
import type { PostingProblem } from "../utils/posting/preflight";
import { todayInTimezone } from "../utils/zoned-date";
import { assertNoCycle } from "./cycle";
import { resolveLineType } from "./line-type";
import {
  COMPONENT_KINDS,
  LINE_NOT_FOUND,
  MAX_LINES_PER_METHOD,
  METHOD_NOT_FOUND,
  type Transaction,
} from "./types";
import { withMethodWrite } from "./write";

// BOM lines. Block by default (00 rule 11):
// - the component is a part, material or consumable of the workspace, active
//   when first used, and never the parent (nor anything above it);
// - the quantity is above zero (the reference allows zero and drops it on
//   copy) and the scrap allowance is 0 to below 100 %;
// - a line in another unit than the component's own needs a conversion
//   factor (component units per line unit): units are never mixed silently;
// - how the line is supplied follows the component: made components are a
//   sub-assembly (default) or a kit, bought and stocked ones follow supply;
// - a part made by a change request that is not released yet can only be
//   used by drafts of that same change request.
// An obsolete, unreleased or superseded component is allowed with an
// acknowledged warning.

export const SUPERSEDED_COMPONENT_WARNING = "item_method.component_superseded";

export type LineInput = {
  componentItemId: string;
  quantity: string;
  unitId?: string | null;
  conversionFactor?: string | null;
  scrapPercent?: string | null;
  lineType?: "sub_assembly" | "kit" | "bought" | "stock" | null;
  componentMethodId?: string | null;
  operationId?: string | null;
  note?: string | null;
  consume?: "manual" | "backflush";
};

export type LinePatch = Partial<LineInput> & { position?: number };

type Component = typeof itemTable.$inferSelect;

/** Checks a quantity-like decimal; returns it rounded to `scale`. */
export function positiveDecimal(
  field: string,
  value: string,
  scale = 6,
): string {
  if (!isDecimalString(value) || !fitsQuantityColumn(value)) {
    throw new HTTPException(400, { message: `${field}: Not a number` });
  }
  const rounded = roundDecimal(value, scale);
  if (compareDecimal(rounded, "0", scale) <= 0) {
    throw new HTTPException(422, {
      message: `${field}: Must be greater than zero`,
    });
  }
  return rounded;
}

export function scrapDecimal(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "0";
  if (!isDecimalString(value)) {
    throw new HTTPException(400, { message: "scrapPercent: Not a number" });
  }
  const rounded = roundDecimal(value, 3);
  if (
    compareDecimal(rounded, "0", 3) < 0 ||
    compareDecimal(rounded, "100", 3) >= 0
  ) {
    throw new HTTPException(422, {
      message: "scrapPercent: Must be at least 0 and below 100",
    });
  }
  return rounded;
}

export async function loadMethodHead(methodId: string) {
  const [method] = await db
    .select({
      id: itemMethodTable.id,
      workspaceId: itemMethodTable.workspaceId,
      itemId: itemMethodTable.itemId,
      changeId: itemMethodTable.changeId,
    })
    .from(itemMethodTable)
    .where(eq(itemMethodTable.id, methodId))
    .limit(1);
  if (!method) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
  return method;
}

export async function loadComponent(workspaceId: string, itemId: string) {
  const [component] = await db
    .select()
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!component) {
    throw new HTTPException(422, { message: "componentItemId: Unknown item" });
  }
  return component;
}

/**
 * Why an item can't be used on a method, or null. A part or revision a change
 * request made is inactive until that change is released; the change's own
 * drafts (and only those) may use it before. Release activates it together
 * with the drafts, in one transaction. Pure, for the unit tests.
 */
export function unreleasedUseProblem(
  method: { changeId: string | null },
  item: Pick<Component, "active" | "createdByChangeId" | "revisionStatus">,
): string | null {
  if (item.createdByChangeId && item.revisionStatus === "draft") {
    return item.createdByChangeId === method.changeId
      ? null
      : "This item is new in a change request that is not released yet";
  }
  return item.active ? null : "The item is inactive";
}

/** Checks a component for a new use and returns the warnings it raises. */
export async function checkComponentUse(
  method: { workspaceId: string; itemId: string; changeId: string | null },
  component: Component,
): Promise<PostingProblem[]> {
  if (!(COMPONENT_KINDS as readonly string[]).includes(component.kind)) {
    throw new HTTPException(422, {
      message:
        "componentItemId: Only parts, materials and consumables can be BOM components",
    });
  }
  if (component.id === method.itemId) {
    throw new HTTPException(422, {
      message: "componentItemId: An item can't be a component of itself",
    });
  }
  const refusal = unreleasedUseProblem(method, component);
  if (refusal) {
    throw new HTTPException(422, { message: `componentItemId: ${refusal}` });
  }
  const problems: PostingProblem[] = [];
  const values = { number: component.number, revision: component.revision };
  const target = { type: "item", id: component.id };
  const label = component.revision
    ? `${component.number} rev ${component.revision}`
    : component.number;
  if (component.revisionStatus === "obsolete") {
    problems.push({
      code: "item_obsolete",
      severity: "warn",
      message: `${label} is obsolete.`,
      values,
      target,
    });
  } else if (
    component.revisionStatus === "draft" &&
    !component.isCurrentRevision &&
    !component.createdByChangeId
  ) {
    problems.push({
      code: "item_draft_revision",
      severity: "warn",
      message: `${label} is a draft revision that is not released yet.`,
      values,
      target,
    });
  }
  // A supersession covers the number, whichever revision it was set on.
  const supersession = await supersessionOf(component);
  if (!supersession) return problems;
  const [workspace] = await db
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, method.workspaceId))
    .limit(1);
  const today = todayInTimezone(workspace?.timezone ?? "UTC");
  const takesEffect =
    supersession.effectiveFrom ?? supersession.discontinuedOn ?? null;
  if (takesEffect === null || takesEffect <= today) {
    problems.push({
      code: SUPERSEDED_COMPONENT_WARNING,
      severity: "warn",
      message: `${component.number} is superseded; check whether its successor should be used.`,
      values: {
        number: component.number,
        mode: supersession.mode,
        successorItemId: supersession.successor?.id ?? null,
      },
      target,
    });
  }
  return problems;
}

export async function resolveUnit(
  workspaceId: string,
  component: Component,
  unitId: string | null | undefined,
  conversionFactor: string | null | undefined,
) {
  const lineUnitId = unitId || component.unitId;
  if (lineUnitId === component.unitId) {
    return { unitId: lineUnitId, conversionFactor: null };
  }
  const [unit] = await db
    .select({ id: unitTable.id })
    .from(unitTable)
    .where(
      and(eq(unitTable.id, lineUnitId), eq(unitTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!unit) throw new HTTPException(422, { message: "unitId: Unknown unit" });
  if (!conversionFactor) {
    throw new HTTPException(422, {
      message:
        "conversionFactor: Required when the line's unit is not the component's unit",
    });
  }
  return {
    unitId: lineUnitId,
    conversionFactor: positiveDecimal("conversionFactor", conversionFactor, 12),
  };
}

export async function resolveComponentMethod(
  method: { changeId: string | null },
  component: Component,
  lineType: string,
  requested: string | null | undefined,
) {
  if (lineType !== "sub_assembly" && lineType !== "kit") return null;
  if (requested) {
    const [version] = await db
      .select({
        id: itemMethodTable.id,
        status: itemMethodTable.status,
        changeId: itemMethodTable.changeId,
      })
      .from(itemMethodTable)
      .where(
        and(
          eq(itemMethodTable.id, requested),
          eq(itemMethodTable.itemId, component.id),
        ),
      )
      .limit(1);
    if (
      !version ||
      version.status === "archived" ||
      // A change request's draft is used by that change's drafts only.
      (version.changeId !== null && version.changeId !== method.changeId)
    ) {
      throw new HTTPException(422, {
        message:
          "componentMethodId: Not an active or draft version of the component",
      });
    }
    return version.id;
  }
  const [active] = await db
    .select({ id: itemMethodTable.id })
    .from(itemMethodTable)
    .where(
      and(
        eq(itemMethodTable.itemId, component.id),
        eq(itemMethodTable.status, "active"),
      ),
    )
    .limit(1);
  return active?.id ?? null;
}

async function assertOperationOfMethod(
  tx: Transaction,
  methodId: string,
  operationId: string | null | undefined,
) {
  if (!operationId) return null;
  const [operation] = await tx
    .select({ id: itemMethodOperationTable.id })
    .from(itemMethodOperationTable)
    .where(
      and(
        eq(itemMethodOperationTable.id, operationId),
        eq(itemMethodOperationTable.methodId, methodId),
      ),
    )
    .limit(1);
  if (!operation) {
    throw new HTTPException(422, {
      message: "operationId: Not an operation of this method",
    });
  }
  return operation.id;
}

export async function addLine(input: {
  methodId: string;
  actorId: string;
  line: LineInput;
  acknowledgedWarnings?: string[];
}) {
  const head = await loadMethodHead(input.methodId);
  const component = await loadComponent(
    head.workspaceId,
    input.line.componentItemId,
  );
  const problems = await checkComponentUse(head, component);
  const quantity = positiveDecimal("quantity", input.line.quantity);
  const scrapPercent = scrapDecimal(input.line.scrapPercent);
  const unit = await resolveUnit(
    head.workspaceId,
    component,
    input.line.unitId,
    input.line.conversionFactor,
  );
  const lineType = resolveLineType(component.supply, input.line.lineType);
  const componentMethodId = await resolveComponentMethod(
    head,
    component,
    lineType,
    input.line.componentMethodId,
  );

  return withMethodWrite({ ...input, problems }, async (tx, { method }) => {
    await assertNoCycle(tx, method.itemId, component.id);
    const operationId = await assertOperationOfMethod(
      tx,
      method.id,
      input.line.operationId,
    );
    const [stats] = await tx
      .select({ n: count(), last: max(itemMethodLineTable.position) })
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, method.id));
    if ((stats?.n ?? 0) >= MAX_LINES_PER_METHOD) {
      throw new HTTPException(422, {
        message: `A method holds at most ${MAX_LINES_PER_METHOD} BOM lines`,
      });
    }
    const [line] = await tx
      .insert(itemMethodLineTable)
      .values({
        workspaceId: method.workspaceId,
        methodId: method.id,
        parentItemId: method.itemId,
        componentItemId: component.id,
        componentMethodId,
        quantity,
        unitId: unit.unitId,
        conversionFactor: unit.conversionFactor,
        scrapPercent,
        position: (stats?.last ?? -1) + 1,
        lineType,
        operationId,
        note: input.line.note?.trim() || null,
        consume: input.line.consume ?? "manual",
      })
      .returning({ id: itemMethodLineTable.id });
    return { id: line?.id ?? "" };
  });
}

async function loadLine(lineId: string) {
  const [line] = await db
    .select()
    .from(itemMethodLineTable)
    .where(eq(itemMethodLineTable.id, lineId))
    .limit(1);
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  return line;
}

export async function updateLine(input: {
  lineId: string;
  actorId: string;
  patch: LinePatch;
  acknowledgedWarnings?: string[];
}) {
  const line = await loadLine(input.lineId);
  const head = await loadMethodHead(line.methodId);
  const patch = input.patch;
  const changingComponent =
    patch.componentItemId !== undefined &&
    patch.componentItemId !== line.componentItemId;
  const component = await loadComponent(
    head.workspaceId,
    patch.componentItemId ?? line.componentItemId,
  );
  const problems = changingComponent
    ? await checkComponentUse(head, component)
    : [];

  const set: Partial<typeof itemMethodLineTable.$inferInsert> = {};
  if (changingComponent) set.componentItemId = component.id;
  if (patch.quantity !== undefined) {
    set.quantity = positiveDecimal("quantity", patch.quantity);
  }
  if (patch.scrapPercent !== undefined) {
    set.scrapPercent = scrapDecimal(patch.scrapPercent);
  }
  if (
    changingComponent ||
    patch.unitId !== undefined ||
    patch.conversionFactor !== undefined
  ) {
    const unit = await resolveUnit(
      head.workspaceId,
      component,
      patch.unitId !== undefined ? patch.unitId : line.unitId,
      patch.conversionFactor !== undefined
        ? patch.conversionFactor
        : line.conversionFactor === null
          ? null
          : String(line.conversionFactor),
    );
    set.unitId = unit.unitId;
    set.conversionFactor = unit.conversionFactor;
  }
  if (
    changingComponent ||
    patch.lineType !== undefined ||
    patch.componentMethodId !== undefined
  ) {
    const lineType = resolveLineType(
      component.supply,
      patch.lineType ?? line.lineType,
    );
    set.lineType = lineType;
    set.componentMethodId = await resolveComponentMethod(
      head,
      component,
      lineType,
      patch.componentMethodId !== undefined
        ? patch.componentMethodId
        : changingComponent
          ? null
          : line.componentMethodId,
    );
  }
  if (patch.note !== undefined) set.note = patch.note?.trim() || null;
  if (patch.consume !== undefined) set.consume = patch.consume;
  if (patch.position !== undefined) set.position = patch.position;

  return withMethodWrite(
    {
      methodId: line.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
      problems,
    },
    async (tx, { method }) => {
      if (changingComponent) {
        await assertNoCycle(tx, method.itemId, component.id);
      }
      if (patch.operationId !== undefined) {
        set.operationId = await assertOperationOfMethod(
          tx,
          method.id,
          patch.operationId,
        );
      }
      if (Object.keys(set).length > 0) {
        const updated = await tx
          .update(itemMethodLineTable)
          .set(set)
          .where(
            and(
              eq(itemMethodLineTable.id, line.id),
              eq(itemMethodLineTable.methodId, method.id),
            ),
          )
          .returning({ id: itemMethodLineTable.id });
        if (updated.length === 0) {
          throw new HTTPException(404, { message: LINE_NOT_FOUND });
        }
      }
      return { id: line.id };
    },
  );
}

export async function deleteLine(input: {
  lineId: string;
  actorId: string;
  acknowledgedWarnings?: string[];
}) {
  const line = await loadLine(input.lineId);
  return withMethodWrite(
    {
      methodId: line.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx, { method }) => {
      await tx
        .delete(itemMethodLineTable)
        .where(
          and(
            eq(itemMethodLineTable.id, line.id),
            eq(itemMethodLineTable.methodId, method.id),
          ),
        );
      return { id: line.id, deleted: true as const };
    },
  );
}

/**
 * Puts a method's rows in the given order. The list must name every row of
 * that one method exactly once (a bulk write touches one method, so one
 * lock check covers it).
 */
export function assertSameSet(
  given: readonly string[],
  existing: readonly string[],
): void {
  const set = new Set(given);
  if (
    set.size !== given.length ||
    set.size !== existing.length ||
    existing.some((id) => !set.has(id))
  ) {
    throw new HTTPException(422, {
      message: "ids: Name every row of this method exactly once",
    });
  }
}

export async function reorderLines(input: {
  methodId: string;
  actorId: string;
  ids: string[];
  acknowledgedWarnings?: string[];
}) {
  return withMethodWrite(input, async (tx, { method }) => {
    const rows = await tx
      .select({ id: itemMethodLineTable.id })
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, method.id))
      .orderBy(asc(itemMethodLineTable.id));
    assertSameSet(
      input.ids,
      rows.map((row) => row.id),
    );
    for (const [position, id] of input.ids.entries()) {
      await tx
        .update(itemMethodLineTable)
        .set({ position })
        .where(
          and(
            eq(itemMethodLineTable.id, id),
            eq(itemMethodLineTable.methodId, method.id),
          ),
        );
    }
    return { ids: input.ids };
  });
}
