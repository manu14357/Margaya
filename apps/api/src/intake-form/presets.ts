import { and, asc, count, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { intakeFormPresetTable, intakeFormTable } from "../database/schema";
import {
  formFieldValueError,
  loadFormFields,
  type PublicField,
  publicFormPath,
} from "./service";

// Prefilled form links (QR labels): a preset fills some of the form's custom
// fields and may lock them. Values are checked against the form's fields
// when saved, again when the public form is read, and again on submit, so a
// preset can never carry a value the form itself would refuse.

export const MAX_PRESET_NAME = 120;
export const MAX_PRESETS_PER_PROJECT = 500;

export type PresetRow = typeof intakeFormPresetTable.$inferSelect;

export type PresetInput = {
  name: string;
  values: Record<string, string>;
  lockedFieldIds: string[];
};

/**
 * The preset's values cleaned against the form's fields: trimmed, empty
 * ones dropped, each checked like a submission. Locked ids must have a value.
 */
export function cleanPresetValues(
  fields: PublicField[],
  values: Record<string, string>,
  lockedFieldIds: string[],
) {
  const byId = new Map(fields.map((field) => [field.id, field]));
  const cleaned: Record<string, string> = {};
  for (const [id, raw] of Object.entries(values)) {
    const field = byId.get(id);
    if (!field) {
      throw new HTTPException(400, {
        message: "A prefilled field isn't on the form",
      });
    }
    const value = raw.trim();
    if (value === "") continue;
    const error = formFieldValueError(field, value);
    if (error) throw new HTTPException(400, { message: error });
    cleaned[id] = value;
  }
  const locked = [...new Set(lockedFieldIds)];
  if (locked.some((id) => !(id in cleaned))) {
    throw new HTTPException(400, {
      message: "Only a prefilled field can be locked",
    });
  }
  return { values: cleaned, lockedFieldIds: locked };
}

/** What the public form shows of a preset: values that still fit the form. */
export function publicPreset(fields: PublicField[], preset: PresetRow) {
  const byId = new Map(fields.map((field) => [field.id, field]));
  const values: Record<string, string> = {};
  for (const [id, value] of Object.entries(preset.values ?? {})) {
    const field = byId.get(id);
    if (field && value !== "" && !formFieldValueError(field, value)) {
      values[id] = value;
    }
  }
  return {
    name: preset.name,
    values,
    lockedFieldIds: (preset.lockedFieldIds ?? []).filter((id) => id in values),
  };
}

/** The submitted custom values with the preset's locked values forced in. */
export function applyPresetValues(
  fields: PublicField[],
  given: Record<string, string> | undefined,
  preset: PresetRow | null,
): Record<string, string> {
  const result = { ...(given ?? {}) };
  if (!preset) return result;
  const shown = publicPreset(fields, preset);
  for (const id of shown.lockedFieldIds) {
    const value = shown.values[id];
    if (value !== undefined) result[id] = value;
  }
  return result;
}

/** A preset of this project, or null (unknown ids lock nothing). */
export async function loadPreset(
  projectId: string,
  presetId: string,
): Promise<PresetRow | null> {
  if (!presetId || presetId.length > 64) return null;
  const [row] = await db
    .select()
    .from(intakeFormPresetTable)
    .where(
      and(
        eq(intakeFormPresetTable.id, presetId),
        eq(intakeFormPresetTable.projectId, projectId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function formOf(projectId: string) {
  const [form] = await db
    .select({
      token: intakeFormTable.token,
      customFieldIds: intakeFormTable.customFieldIds,
    })
    .from(intakeFormTable)
    .where(eq(intakeFormTable.projectId, projectId))
    .limit(1);
  if (!form) {
    throw new HTTPException(404, {
      message: "Save the request form before adding prefilled links",
    });
  }
  return form;
}

export function presetPath(formToken: string, presetId: string) {
  return `${publicFormPath(formToken)}?preset=${encodeURIComponent(presetId)}`;
}

function toPreset(row: PresetRow, formToken: string) {
  return {
    id: row.id,
    name: row.name,
    values: row.values ?? {},
    lockedFieldIds: row.lockedFieldIds ?? [],
    path: presetPath(formToken, row.id),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function cleanName(name: string) {
  const trimmed = name.replace(/\s+/g, " ").trim();
  if (!trimmed) throw new HTTPException(400, { message: "Add a name" });
  return trimmed.slice(0, MAX_PRESET_NAME);
}

export async function listPresets(projectId: string) {
  const [form] = await db
    .select({ token: intakeFormTable.token })
    .from(intakeFormTable)
    .where(eq(intakeFormTable.projectId, projectId))
    .limit(1);
  if (!form) return [];
  const rows = await db
    .select()
    .from(intakeFormPresetTable)
    .where(eq(intakeFormPresetTable.projectId, projectId))
    .orderBy(asc(intakeFormPresetTable.name), asc(intakeFormPresetTable.id))
    .limit(MAX_PRESETS_PER_PROJECT);
  return rows.map((row) => toPreset(row, form.token));
}

export async function createPreset(
  projectId: string,
  userId: string,
  input: PresetInput,
) {
  const form = await formOf(projectId);
  const fields = await loadFormFields(projectId, form.customFieldIds ?? []);
  const cleaned = cleanPresetValues(fields, input.values, input.lockedFieldIds);
  const [total] = await db
    .select({ value: count() })
    .from(intakeFormPresetTable)
    .where(eq(intakeFormPresetTable.projectId, projectId));
  if ((total?.value ?? 0) >= MAX_PRESETS_PER_PROJECT) {
    throw new HTTPException(400, {
      message: `A form can have at most ${MAX_PRESETS_PER_PROJECT} prefilled links`,
    });
  }
  const [row] = await db
    .insert(intakeFormPresetTable)
    .values({
      projectId,
      name: cleanName(input.name),
      ...cleaned,
      createdBy: userId,
    })
    .returning();
  if (!row) throw new HTTPException(500, { message: "Failed to save" });
  return toPreset(row, form.token);
}

export async function updatePreset(
  projectId: string,
  presetId: string,
  input: Partial<PresetInput>,
) {
  const form = await formOf(projectId);
  const existing = await loadPreset(projectId, presetId);
  if (!existing) {
    throw new HTTPException(404, { message: "Prefilled link not found" });
  }
  const fields = await loadFormFields(projectId, form.customFieldIds ?? []);
  const cleaned = cleanPresetValues(
    fields,
    input.values ?? existing.values ?? {},
    input.lockedFieldIds ?? existing.lockedFieldIds ?? [],
  );
  const [row] = await db
    .update(intakeFormPresetTable)
    .set({
      ...(input.name !== undefined ? { name: cleanName(input.name) } : {}),
      ...cleaned,
    })
    .where(
      and(
        eq(intakeFormPresetTable.id, presetId),
        eq(intakeFormPresetTable.projectId, projectId),
      ),
    )
    .returning();
  if (!row) {
    throw new HTTPException(404, { message: "Prefilled link not found" });
  }
  return toPreset(row, form.token);
}

export async function deletePreset(projectId: string, presetId: string) {
  const [row] = await db
    .delete(intakeFormPresetTable)
    .where(
      and(
        eq(intakeFormPresetTable.id, presetId),
        eq(intakeFormPresetTable.projectId, projectId),
      ),
    )
    .returning({ id: intakeFormPresetTable.id });
  if (!row) {
    throw new HTTPException(404, { message: "Prefilled link not found" });
  }
  return { id: row.id };
}
