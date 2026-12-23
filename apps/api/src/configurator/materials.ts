import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  engineeringSettingsTable,
  itemMaterialTable,
  type MaterialPropertyKind,
  materialPropertyTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { createItem, type ItemRow } from "../item/items";
import { CONFIGURATOR_EVENTS, MAX_LABEL, MAX_PROPERTIES } from "./types";

// Material properties: substance and form, grade and finish (per substance)
// and dimension (per form), kept per workspace. A material item names its
// properties; the workspace's pattern turns their codes into the number of
// a new material item ("{substance}-{form}-{dimension}" gives "ST-SH-2").

type Executor = Pick<typeof db, "select">;
export type MaterialPropertyRow = typeof materialPropertyTable.$inferSelect;

const PARENT_KIND: Partial<Record<MaterialPropertyKind, MaterialPropertyKind>> =
  { grade: "substance", finish: "substance", dimension: "form" };
const TOKENS = ["substance", "form", "grade", "finish", "dimension"] as const;
export const MAX_PATTERN = 80;

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

function pgCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string }; code?: string }) ?? {};
  return cause.code ?? cause.cause?.code;
}

export async function listProperties(workspaceId: string) {
  return db
    .select()
    .from(materialPropertyTable)
    .where(eq(materialPropertyTable.workspaceId, workspaceId))
    .orderBy(
      asc(materialPropertyTable.kind),
      asc(materialPropertyTable.position),
      asc(sql`lower(${materialPropertyTable.name})`),
    );
}

async function changed(workspaceId: string, userId: string) {
  await publishEvent(CONFIGURATOR_EVENTS.materialsChanged, {
    workspaceId,
    userId,
  });
}

export async function saveProperty(
  workspaceId: string,
  userId: string,
  input: {
    propertyId?: string;
    kind: MaterialPropertyKind;
    code: string;
    name: string;
    parentId?: string | null;
    archived?: boolean;
  },
) {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!/^[A-Z0-9][A-Z0-9._-]{0,9}$/.test(code)) {
    bad("code: 1 to 10 letters, digits, dots, dashes or underscores");
  }
  if (!name) bad("name: required");
  if (name.length > MAX_LABEL) bad(`name: at most ${MAX_LABEL} characters`);
  const parentKind = PARENT_KIND[input.kind];
  let parentId: string | null = null;
  if (parentKind) {
    if (!input.parentId) bad(`parentId: choose the ${parentKind}`);
    const [parent] = await db
      .select({ id: materialPropertyTable.id })
      .from(materialPropertyTable)
      .where(
        and(
          eq(materialPropertyTable.id, input.parentId),
          eq(materialPropertyTable.workspaceId, workspaceId),
          eq(materialPropertyTable.kind, parentKind),
        ),
      )
      .limit(1);
    if (!parent) bad(`parentId: not a ${parentKind} of this workspace`);
    parentId = parent.id;
  }
  try {
    if (input.propertyId) {
      const [row] = await db
        .update(materialPropertyTable)
        .set({
          code,
          name,
          parentId,
          ...(input.archived !== undefined
            ? { archivedAt: input.archived ? new Date() : null }
            : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(materialPropertyTable.id, input.propertyId),
            eq(materialPropertyTable.workspaceId, workspaceId),
            eq(materialPropertyTable.kind, input.kind),
          ),
        )
        .returning({ id: materialPropertyTable.id });
      if (!row) throw new HTTPException(404, { message: "Property not found" });
    } else {
      const [{ n } = { n: 0 }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(materialPropertyTable)
        .where(eq(materialPropertyTable.workspaceId, workspaceId));
      if (n >= MAX_PROPERTIES) {
        throw new HTTPException(422, {
          message: `A workspace holds at most ${MAX_PROPERTIES} material properties`,
        });
      }
      await db.insert(materialPropertyTable).values({
        workspaceId,
        kind: input.kind,
        code,
        name,
        parentId,
        position: n,
      });
    }
  } catch (error) {
    if (pgCode(error) === "23505") {
      throw new HTTPException(409, { message: "This code is taken here" });
    }
    throw error;
  }
  await changed(workspaceId, userId);
}

/** Refused (409) while an item uses it: archive it instead. */
export async function deleteProperty(
  workspaceId: string,
  userId: string,
  propertyId: string,
) {
  try {
    const [row] = await db
      .delete(materialPropertyTable)
      .where(
        and(
          eq(materialPropertyTable.id, propertyId),
          eq(materialPropertyTable.workspaceId, workspaceId),
        ),
      )
      .returning({ id: materialPropertyTable.id });
    if (!row) throw new HTTPException(404, { message: "Property not found" });
  } catch (error) {
    if (pgCode(error) === "23503") {
      throw new HTTPException(409, {
        message: "Items use this property. Archive it instead.",
      });
    }
    throw error;
  }
  await changed(workspaceId, userId);
}

// --- settings ---------------------------------------------------------------

export async function getEngineeringSettings(
  workspaceId: string,
  executor: Executor = db,
) {
  const [row] = await executor
    .select()
    .from(engineeringSettingsTable)
    .where(eq(engineeringSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return { materialNumberPattern: row?.materialNumberPattern ?? null };
}

/** Checks a pattern: text and the five tokens, at least one token. */
export function checkPattern(pattern: string): string {
  const value = pattern.trim();
  if (value.length > MAX_PATTERN)
    bad(`materialNumberPattern: at most ${MAX_PATTERN} characters`);
  const tokens = [...value.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]);
  if (tokens.length === 0) {
    bad(
      "materialNumberPattern: use at least one of {substance} {form} {grade} {finish} {dimension}",
    );
  }
  for (const token of tokens) {
    if (!(TOKENS as readonly string[]).includes(token as string)) {
      bad(`materialNumberPattern: {${token}} is not a property`);
    }
  }
  if (/[{}]/.test(value.replace(/\{[a-z]+\}/g, ""))) {
    bad("materialNumberPattern: a brace is not closed");
  }
  return value;
}

export async function updateEngineeringSettings(
  workspaceId: string,
  userId: string,
  input: { materialNumberPattern: string | null },
) {
  const pattern = input.materialNumberPattern?.trim()
    ? checkPattern(input.materialNumberPattern)
    : null;
  const before = await getEngineeringSettings(workspaceId);
  await db
    .insert(engineeringSettingsTable)
    .values({ workspaceId, materialNumberPattern: pattern, updatedBy: userId })
    .onConflictDoUpdate({
      target: engineeringSettingsTable.workspaceId,
      set: {
        materialNumberPattern: pattern,
        updatedBy: userId,
        updatedAt: new Date(),
      },
    });
  if (before.materialNumberPattern !== pattern) {
    await publishEvent(CONFIGURATOR_EVENTS.settingsChanged, {
      workspaceId,
      userId,
      materialNumberPattern: pattern,
    });
  }
  return getEngineeringSettings(workspaceId);
}

// --- an item's properties ---------------------------------------------------

export type MaterialChoice = Partial<
  Record<
    "substanceId" | "formId" | "gradeId" | "finishId" | "dimensionId",
    string | null
  >
>;

/** Loads and checks the chosen properties: kinds and the cascade. */
async function checkChoice(workspaceId: string, choice: MaterialChoice) {
  const ids = Object.values(choice).filter((id): id is string => Boolean(id));
  const rows = ids.length
    ? await db
        .select()
        .from(materialPropertyTable)
        .where(
          and(
            eq(materialPropertyTable.workspaceId, workspaceId),
            inArray(materialPropertyTable.id, ids),
          ),
        )
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const pick = (field: keyof MaterialChoice, kind: MaterialPropertyKind) => {
    const id = choice[field];
    if (!id) return null;
    const row = byId.get(id);
    if (!row || row.kind !== kind)
      bad(`${field}: not a ${kind} of this workspace`);
    return row;
  };
  const substance = pick("substanceId", "substance");
  const form = pick("formId", "form");
  const grade = pick("gradeId", "grade");
  const finish = pick("finishId", "finish");
  const dimension = pick("dimensionId", "dimension");
  if ((grade || finish) && !substance)
    bad("substanceId: choose the substance first");
  if (grade && grade.parentId !== substance?.id)
    bad("gradeId: not a grade of this substance");
  if (finish && finish.parentId !== substance?.id)
    bad("finishId: not a finish of this substance");
  if (dimension && !form) bad("formId: choose the form first");
  if (dimension && dimension.parentId !== form?.id)
    bad("dimensionId: not a size of this form");
  return { substance, form, grade, finish, dimension };
}

type Picked = Awaited<ReturnType<typeof checkChoice>>;

/** The number a pattern gives; null without a pattern or a token's value. */
export function patternNumber(
  pattern: string | null,
  picked: Partial<Record<(typeof TOKENS)[number], { code: string } | null>>,
) {
  if (!pattern) return null;
  let missing = false;
  const number = pattern.replace(/\{([a-z]+)\}/g, (_, token: string) => {
    const value = picked[token as (typeof TOKENS)[number]]?.code;
    if (!value) missing = true;
    return value ?? "";
  });
  return missing ? null : number;
}

/** The name the properties give: "Steel Sheet S235 Galvanized 2 mm". */
export function propertiesName(picked: Partial<Picked>) {
  return [
    picked.substance,
    picked.form,
    picked.grade,
    picked.finish,
    picked.dimension,
  ]
    .flatMap((row) => (row ? [row.name] : []))
    .join(" ");
}

export async function itemMaterialOf(itemId: string) {
  const [row] = await db
    .select()
    .from(itemMaterialTable)
    .where(eq(itemMaterialTable.itemId, itemId))
    .limit(1);
  if (!row) return null;
  const picked = await checkChoice(row.workspaceId, row).catch(() => null);
  const settings = await getEngineeringSettings(row.workspaceId);
  return {
    substanceId: row.substanceId,
    formId: row.formId,
    gradeId: row.gradeId,
    finishId: row.finishId,
    dimensionId: row.dimensionId,
    name: picked ? propertiesName(picked) : "",
    suggestedNumber: picked
      ? patternNumber(settings.materialNumberPattern, picked)
      : null,
  };
}

export async function setItemMaterial(
  item: ItemRow,
  userId: string,
  choice: MaterialChoice,
) {
  await checkChoice(item.workspaceId, choice);
  const empty = Object.values(choice).every((id) => !id);
  if (empty) {
    await db
      .delete(itemMaterialTable)
      .where(eq(itemMaterialTable.itemId, item.id));
  } else {
    const values = {
      substanceId: choice.substanceId ?? null,
      formId: choice.formId ?? null,
      gradeId: choice.gradeId ?? null,
      finishId: choice.finishId ?? null,
      dimensionId: choice.dimensionId ?? null,
    };
    await db
      .insert(itemMaterialTable)
      .values({
        ...values,
        itemId: item.id,
        workspaceId: item.workspaceId,
        updatedBy: userId,
      })
      .onConflictDoUpdate({
        target: itemMaterialTable.itemId,
        set: { ...values, updatedBy: userId, updatedAt: new Date() },
      });
  }
  await publishEvent(CONFIGURATOR_EVENTS.itemMaterialChanged, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    userId,
  });
  return itemMaterialOf(item.id);
}

/**
 * A new material item from its properties: the name from their names, the
 * number from the pattern (else the item sequence).
 */
export async function createMaterialItem(input: {
  workspaceId: string;
  userId: string;
  choice: MaterialChoice;
  unitId?: string | null;
  name?: string | null;
}) {
  const picked = await checkChoice(input.workspaceId, input.choice);
  if (!picked.substance || !picked.form) {
    bad("Choose at least the substance and the form");
  }
  const settings = await getEngineeringSettings(input.workspaceId);
  const number = patternNumber(settings.materialNumberPattern, picked);
  if (settings.materialNumberPattern && !number) {
    bad("The number pattern needs a property you left empty");
  }
  const item = await createItem({
    workspaceId: input.workspaceId,
    userId: input.userId,
    number,
    kind: "material",
    name: input.name?.trim() || propertiesName(picked),
    unitId: input.unitId ?? null,
    supply: "buy",
  });
  await setItemMaterial(item, input.userId, input.choice);
  return item;
}
