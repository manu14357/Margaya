import {
  decimalPlaces,
  EACH_UNIT_CODE,
  fitsQuantityColumn,
  isDecimalString,
  isStandardUnitActive,
  roundDecimal,
  STANDARD_UNITS,
  type UnitDimension,
  type UnitSystem,
} from "@margaya/apps";
import { and, asc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { unitConversionTable, unitTable } from "../database/schema";
import { publishEvent } from "../events";
import { CodedError } from "../record-import/problems";

export type UnitRow = typeof unitTable.$inferSelect;
export type ConversionRow = typeof unitConversionTable.$inferSelect;

export const UNIT_NOT_FOUND = "Unit not found";
export const CONVERSION_NOT_FOUND = "Conversion not found";
export const UNIT_CODE_TAKEN = "Another unit already uses this code";
export const EACH_PROTECTED = "Each can't be renamed, turned off or deleted";
export const UNIT_IN_USE =
  "Records still use this unit. Turn it off instead; its records keep it.";

const FACTOR_SCALE = 12;

function pgCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string }; code?: string }) ?? {};
  return cause.code ?? cause.cause?.code;
}

export function isProtectedUnit(unit: Pick<UnitRow, "standardCode">): boolean {
  return unit.standardCode === EACH_UNIT_CODE;
}

function unitOut(row: UnitRow) {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    code: row.code,
    name: row.name,
    dimension: row.dimension,
    decimals: row.decimals,
    active: row.active,
    standardCode: row.standardCode,
    protected: isProtectedUnit(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function conversionOut(row: ConversionRow) {
  return {
    id: row.id,
    fromUnitId: row.fromUnitId,
    toUnitId: row.toUnitId,
    factor: roundDecimal(row.factor, FACTOR_SCALE),
  };
}

/**
 * Seeds the standard list the first time a workspace reads its units:
 * metric units on, imperial off (an admin switches with "use imperial"),
 * counts and time always on, and each unit's factor to its dimension's base.
 * Idempotent and safe to run from two requests at once.
 */
export async function ensureStandardUnits(
  workspaceId: string,
  system: UnitSystem = "metric",
) {
  const [existing] = await db
    .select({ id: unitTable.id })
    .from(unitTable)
    .where(eq(unitTable.workspaceId, workspaceId))
    .limit(1);
  if (existing) return;

  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`unit_seed:${workspaceId}`}))`,
    );
    const [again] = await tx
      .select({ id: unitTable.id })
      .from(unitTable)
      .where(eq(unitTable.workspaceId, workspaceId))
      .limit(1);
    if (again) return;

    const inserted = await tx
      .insert(unitTable)
      .values(
        STANDARD_UNITS.map((unit) => ({
          workspaceId,
          // The web shows the translated standard name while the stored
          // English name is unchanged.
          code: unit.code,
          name: unit.name,
          dimension: unit.dimension,
          decimals: unit.decimals,
          active: isStandardUnitActive(unit, system),
          standardCode: unit.code,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: unitTable.id, standardCode: unitTable.standardCode });
    const idByCode = new Map(
      inserted.map((row) => [row.standardCode ?? "", row.id]),
    );
    const conversions = STANDARD_UNITS.flatMap((unit) => {
      const fromUnitId = idByCode.get(unit.code);
      const toUnitId = unit.toBase ? idByCode.get(unit.toBase.code) : null;
      return unit.toBase && fromUnitId && toUnitId
        ? [{ workspaceId, fromUnitId, toUnitId, factor: unit.toBase.factor }]
        : [];
    });
    if (conversions.length > 0) {
      await tx
        .insert(unitConversionTable)
        .values(conversions)
        .onConflictDoNothing();
    }
  });
}

export async function listUnits(
  workspaceId: string,
  options: { includeInactive?: boolean } = {},
) {
  await ensureStandardUnits(workspaceId);
  const units = await db
    .select()
    .from(unitTable)
    .where(
      and(
        eq(unitTable.workspaceId, workspaceId),
        options.includeInactive === false
          ? eq(unitTable.active, true)
          : undefined,
      ),
    )
    .orderBy(asc(unitTable.dimension), asc(unitTable.code));
  const conversions = await db
    .select()
    .from(unitConversionTable)
    .where(eq(unitConversionTable.workspaceId, workspaceId))
    .orderBy(asc(unitConversionTable.createdAt));
  return {
    units: units.map(unitOut),
    conversions: conversions.map(conversionOut),
  };
}

export async function loadUnit(unitId: string): Promise<UnitRow | null> {
  const [row] = await db
    .select()
    .from(unitTable)
    .where(eq(unitTable.id, unitId))
    .limit(1);
  return row ?? null;
}

export async function loadConversion(
  conversionId: string,
): Promise<ConversionRow | null> {
  const [row] = await db
    .select()
    .from(unitConversionTable)
    .where(eq(unitConversionTable.id, conversionId))
    .limit(1);
  return row ?? null;
}

async function assertCodeFree(
  workspaceId: string,
  code: string,
  exceptId?: string,
) {
  const [row] = await db
    .select({ id: unitTable.id })
    .from(unitTable)
    .where(
      and(
        eq(unitTable.workspaceId, workspaceId),
        sql`lower(${unitTable.code}) = ${code.toLowerCase()}`,
        exceptId ? ne(unitTable.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (row) throw new HTTPException(409, { message: UNIT_CODE_TAKEN });
}

function rethrowUnique(message: string) {
  return (error: unknown): never => {
    if (pgCode(error) === "23505") throw new HTTPException(409, { message });
    throw error;
  };
}

async function unitsChanged(workspaceId: string, userId: string) {
  await publishEvent("unit.changed", { workspaceId, userId });
}

export async function createUnit(input: {
  workspaceId: string;
  userId: string;
  code: string;
  name: string;
  dimension: UnitDimension;
  decimals?: number;
}) {
  await ensureStandardUnits(input.workspaceId);
  await assertCodeFree(input.workspaceId, input.code);
  const [row] = await db
    .insert(unitTable)
    .values({
      workspaceId: input.workspaceId,
      code: input.code,
      name: input.name,
      dimension: input.dimension,
      decimals: input.decimals ?? 0,
      createdBy: input.userId,
    })
    .returning()
    .catch(rethrowUnique(UNIT_CODE_TAKEN));
  if (!row) throw new Error("Unit insert returned no row");
  await unitsChanged(row.workspaceId, input.userId);
  return unitOut(row);
}

export async function updateUnit(
  unit: UnitRow,
  userId: string,
  patch: { code?: string; name?: string; decimals?: number; active?: boolean },
) {
  if (isProtectedUnit(unit)) {
    const renames =
      (patch.code !== undefined && patch.code !== unit.code) ||
      (patch.name !== undefined && patch.name !== unit.name);
    if (renames || patch.active === false) {
      throw new HTTPException(409, { message: EACH_PROTECTED });
    }
  }
  if (patch.code !== undefined && patch.code !== unit.code) {
    await assertCodeFree(unit.workspaceId, patch.code, unit.id);
  }
  const set: Partial<typeof unitTable.$inferInsert> = {};
  // Only real changes are written, so a save that changes nothing is free.
  if (patch.code !== undefined && patch.code !== unit.code)
    set.code = patch.code;
  if (patch.name !== undefined && patch.name !== unit.name)
    set.name = patch.name;
  if (patch.decimals !== undefined && patch.decimals !== unit.decimals) {
    set.decimals = patch.decimals;
  }
  if (patch.active !== undefined && patch.active !== unit.active) {
    set.active = patch.active;
  }
  if (Object.keys(set).length === 0) return unitOut(unit);
  const [row] = await db
    .update(unitTable)
    .set(set)
    .where(eq(unitTable.id, unit.id))
    .returning()
    .catch(rethrowUnique(UNIT_CODE_TAKEN));
  if (!row) throw new HTTPException(404, { message: UNIT_NOT_FOUND });
  await unitsChanged(row.workspaceId, userId);
  return unitOut(row);
}

/**
 * Deletes a unit no record uses; its conversions go with it. App tables
 * reference units with `restrict`, so a unit in use is refused with 409.
 */
export async function deleteUnit(unit: UnitRow, userId: string) {
  if (isProtectedUnit(unit)) {
    throw new HTTPException(409, { message: EACH_PROTECTED });
  }
  try {
    await db.delete(unitTable).where(eq(unitTable.id, unit.id));
  } catch (error) {
    if (pgCode(error) === "23503") {
      throw new HTTPException(409, { message: UNIT_IN_USE });
    }
    throw error;
  }
  await unitsChanged(unit.workspaceId, userId);
  return { id: unit.id, deleted: true as const };
}

/**
 * Turns on the standard units of `system` and turns off those of the other
 * system. Counts, time, Each and custom units are untouched. Turning a unit
 * off only hides it from pickers.
 */
export async function setUnitSystem(
  workspaceId: string,
  userId: string,
  system: UnitSystem,
) {
  await ensureStandardUnits(workspaceId, system);
  const on = STANDARD_UNITS.filter(
    (unit) => unit.system !== "neutral" && unit.system === system,
  ).map((unit) => unit.code);
  const off = STANDARD_UNITS.filter(
    (unit) => unit.system !== "neutral" && unit.system !== system,
  ).map((unit) => unit.code);
  await db.transaction(async (tx) => {
    const scope = and(
      eq(unitTable.workspaceId, workspaceId),
      isNotNull(unitTable.standardCode),
      ne(unitTable.standardCode, EACH_UNIT_CODE),
    );
    await tx
      .update(unitTable)
      .set({ active: true })
      .where(and(scope, inArray(unitTable.standardCode, on)));
    await tx
      .update(unitTable)
      .set({ active: false })
      .where(and(scope, inArray(unitTable.standardCode, off)));
  });
  await unitsChanged(workspaceId, userId);
  return listUnits(workspaceId);
}

async function unitsOf(workspaceId: string, ids: string[]) {
  return db
    .select()
    .from(unitTable)
    .where(
      and(eq(unitTable.workspaceId, workspaceId), inArray(unitTable.id, ids)),
    );
}

export async function createConversion(input: {
  workspaceId: string;
  userId: string;
  fromUnitId: string;
  toUnitId: string;
  factor: string;
}) {
  if (input.fromUnitId === input.toUnitId) {
    throw new HTTPException(400, {
      message: "A conversion needs two different units",
    });
  }
  const units = await unitsOf(input.workspaceId, [
    input.fromUnitId,
    input.toUnitId,
  ]);
  const from = units.find((unit) => unit.id === input.fromUnitId);
  const to = units.find((unit) => unit.id === input.toUnitId);
  // A unit of another workspace reads as unknown.
  if (!from || !to) throw new HTTPException(404, { message: UNIT_NOT_FOUND });
  if (from.dimension !== to.dimension) {
    throw new HTTPException(400, {
      message: "Only units that measure the same thing convert",
    });
  }
  // One pair, one conversion, in either direction.
  const [existing] = await db
    .select({ id: unitConversionTable.id })
    .from(unitConversionTable)
    .where(
      and(
        eq(unitConversionTable.workspaceId, input.workspaceId),
        or(
          and(
            eq(unitConversionTable.fromUnitId, from.id),
            eq(unitConversionTable.toUnitId, to.id),
          ),
          and(
            eq(unitConversionTable.fromUnitId, to.id),
            eq(unitConversionTable.toUnitId, from.id),
          ),
        ),
      ),
    )
    .limit(1);
  const taken = "These units already have a conversion; change its factor";
  if (existing) throw new HTTPException(409, { message: taken });
  const [row] = await db
    .insert(unitConversionTable)
    .values({
      workspaceId: input.workspaceId,
      fromUnitId: from.id,
      toUnitId: to.id,
      factor: input.factor,
      createdBy: input.userId,
    })
    .returning()
    .catch(rethrowUnique(taken));
  if (!row) throw new Error("Conversion insert returned no row");
  await unitsChanged(input.workspaceId, input.userId);
  return conversionOut(row);
}

export async function updateConversion(
  conversion: ConversionRow,
  userId: string,
  factor: string,
) {
  const [row] = await db
    .update(unitConversionTable)
    .set({ factor })
    .where(eq(unitConversionTable.id, conversion.id))
    .returning();
  if (!row) throw new HTTPException(404, { message: CONVERSION_NOT_FOUND });
  await unitsChanged(row.workspaceId, userId);
  return conversionOut(row);
}

export async function deleteConversion(
  conversion: ConversionRow,
  userId: string,
) {
  await db
    .delete(unitConversionTable)
    .where(eq(unitConversionTable.id, conversion.id));
  await unitsChanged(conversion.workspaceId, userId);
  return { id: conversion.id, deleted: true as const };
}

/**
 * For apps: a number past what the database holds is named as such, before
 * the checks that only know "not a number".
 */
export function assertNotTooLarge(value: string, field = "quantity") {
  if (isDecimalString(value) && !fitsQuantityColumn(value)) {
    throw new HTTPException(400, { message: `${field}: too large` });
  }
}

/** The same check for an item loaded with its unit. */
export function assertQuantityFitsItem(
  quantity: string,
  item: { unitCode: string; unitDecimals: number },
) {
  assertQuantityFitsUnit(quantity, {
    code: item.unitCode,
    decimals: item.unitDecimals,
  });
}

/**
 * For apps: refuses a quantity with more decimal places than its unit
 * allows (an "Each" quantity must be whole). Call it on every write of a
 * quantity, after loading the unit from the record's own workspace.
 */
export function assertQuantityFitsUnit(
  quantity: string,
  unit: Pick<UnitRow, "code" | "decimals">,
) {
  if (decimalPlaces(quantity) > unit.decimals) {
    throw new CodedError("unit_decimals", {
      unit: unit.code,
      decimals: unit.decimals,
    });
  }
}
