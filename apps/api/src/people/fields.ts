import { and, asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type MemberFieldType,
  memberFieldTable,
  memberProfileTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import type { ImportCode, ImportValues } from "../record-import/problems";
import { bad, isUniqueViolation, requiredLine } from "../supplier/clean";
import { publishPeopleChange } from "./platform";
import {
  MAX_FIELD_OPTIONS,
  MAX_FIELD_TEXT,
  MAX_MEMBER_FIELDS,
  MAX_NAME,
  PEOPLE_RECORD_EVENTS,
} from "./types";

// Extra facts a workspace keeps about its people. A private field is for
// people who manage people; one the person may fill in is shown to them too.
// The type is fixed once a value exists.

export type MemberField = typeof memberFieldTable.$inferSelect;
export type MemberFieldInput = {
  label: string;
  type: MemberFieldType;
  options?: string[];
  isPrivate?: boolean;
  selfEditable?: boolean;
  position?: number;
};
export type FieldValue = string | number | boolean;

export const FIELD_NOT_FOUND = "Field not found in this workspace";
const LABEL_TAKEN = "Another field already has this name";

type Caller = { workspaceId: string; userId: string };

export async function listMemberFields(
  executor: Executor,
  workspaceId: string,
): Promise<MemberField[]> {
  return executor
    .select()
    .from(memberFieldTable)
    .where(eq(memberFieldTable.workspaceId, workspaceId))
    .orderBy(asc(memberFieldTable.position), asc(memberFieldTable.createdAt));
}

function cleanOptions(type: MemberFieldType, options: readonly string[]) {
  if (type !== "select") return [];
  const seen = new Map<string, string>();
  for (const option of options) {
    const text = requiredLine(option, "options", MAX_NAME);
    if (!seen.has(text.toLowerCase())) seen.set(text.toLowerCase(), text);
  }
  if (seen.size === 0) bad("options: a choice needs at least one option");
  if (seen.size > MAX_FIELD_OPTIONS) {
    bad(`options: at most ${MAX_FIELD_OPTIONS}`);
  }
  return [...seen.values()];
}

/** A typed value; null clears it. Throws 400 for one that doesn't fit. */
export function cleanFieldValue(
  field: Pick<MemberField, "label" | "type" | "options">,
  value: unknown,
): FieldValue | null {
  if (value === null || value === "") return null;
  const refuse = (what: string, code: ImportCode, values?: ImportValues) =>
    bad(`${field.label}: ${what}`, code, values);
  switch (field.type) {
    case "boolean":
      return typeof value === "boolean" ? value : refuse("yes or no", "yes_no");
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? value
        : refuse("a number", "not_number");
    case "date":
      return typeof value === "string" && isDay(value)
        ? value
        : refuse("a date as YYYY-MM-DD", "not_date");
    case "select":
      return (
        field.options.find(
          (option) =>
            typeof value === "string" &&
            option.toLowerCase() === value.trim().toLowerCase(),
        ) ??
        refuse("one of its options", "one_of", {
          options: field.options.join(", "),
        })
      );
    default: {
      if (typeof value !== "string") return refuse("text", "invalid");
      const text = value.trim();
      if (text.length > MAX_FIELD_TEXT) {
        return refuse(`at most ${MAX_FIELD_TEXT} characters`, "too_long", {
          max: MAX_FIELD_TEXT,
        });
      }
      return text || null;
    }
  }
}

/** A real calendar day, YYYY-MM-DD. */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function rethrow(error: unknown): never {
  if (isUniqueViolation(error, "member_field_workspace_label_unique")) {
    throw new HTTPException(409, { message: LABEL_TAKEN });
  }
  throw error;
}

async function announce(caller: Caller, fieldId: string) {
  const { workspaceId } = caller;
  await publishPeopleChange({
    workspaceId,
    recordType: "people",
    recordId: fieldId,
  });
  await publishEvent(PEOPLE_RECORD_EVENTS.settingsChanged, {
    ...caller,
    changed: ["fields"],
  });
}

export async function createMemberField(
  caller: Caller,
  input: MemberFieldInput,
) {
  const { workspaceId } = caller;
  const existing = await listMemberFields(db, workspaceId);
  if (existing.length >= MAX_MEMBER_FIELDS) {
    throw new HTTPException(422, {
      message: `A workspace has at most ${MAX_MEMBER_FIELDS} fields`,
    });
  }
  const [row] = await db
    .insert(memberFieldTable)
    .values({
      workspaceId,
      label: requiredLine(input.label, "label", MAX_NAME),
      type: input.type,
      options: cleanOptions(input.type, input.options ?? []),
      isPrivate: input.isPrivate ?? false,
      selfEditable: input.selfEditable ?? false,
      position: input.position ?? (existing.at(-1)?.position ?? -1) + 1,
    })
    .returning({ id: memberFieldTable.id })
    .catch(rethrow);
  if (!row) throw new Error("The field was not saved");
  await announce(caller, row.id);
  return row.id;
}

async function loadField(
  executor: Executor,
  workspaceId: string,
  fieldId: string,
) {
  const [row] = await executor
    .select()
    .from(memberFieldTable)
    .where(
      and(
        eq(memberFieldTable.id, fieldId),
        eq(memberFieldTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: FIELD_NOT_FOUND });
  return row;
}

async function valuesOf(
  executor: Executor,
  workspaceId: string,
  fieldId: string,
): Promise<Set<unknown>> {
  const { rows } = await executor.execute<{ value: unknown }>(sql`
    select distinct ${memberProfileTable.fields} -> ${fieldId}::text as value
    from ${memberProfileTable}
    where ${memberProfileTable.workspaceId} = ${workspaceId}
      and ${memberProfileTable.fields} -> ${fieldId}::text is not null
  `);
  return new Set(rows.map((row) => row.value));
}

export async function updateMemberField(
  caller: Caller,
  fieldId: string,
  input: Partial<MemberFieldInput>,
) {
  const { workspaceId } = caller;
  await db
    .transaction(async (tx) => {
      const current = await loadField(tx, workspaceId, fieldId);
      const type = input.type ?? current.type;
      const options =
        input.options !== undefined || type !== current.type
          ? cleanOptions(type, input.options ?? current.options)
          : current.options;
      const used = await valuesOf(tx, workspaceId, fieldId);
      if (type !== current.type && used.size > 0) {
        throw new HTTPException(422, {
          message: "People already have a value, so the type can't change",
        });
      }
      const gone = [...used].find(
        (value) => type === "select" && !options.includes(String(value)),
      );
      if (gone !== undefined) {
        throw new HTTPException(422, {
          message: `Someone has "${gone}", so that option has to stay`,
        });
      }
      await tx
        .update(memberFieldTable)
        .set({
          type,
          options,
          ...(input.label !== undefined && {
            label: requiredLine(input.label, "label", MAX_NAME),
          }),
          ...(input.isPrivate !== undefined && { isPrivate: input.isPrivate }),
          ...(input.selfEditable !== undefined && {
            selfEditable: input.selfEditable,
          }),
          ...(input.position !== undefined && { position: input.position }),
        })
        .where(eq(memberFieldTable.id, fieldId));
    })
    .catch(rethrow);
  await announce(caller, fieldId);
}

/** Removes the field and its value from every profile. */
export async function deleteMemberField(caller: Caller, fieldId: string) {
  const { workspaceId } = caller;
  await db.transaction(async (tx) => {
    await loadField(tx, workspaceId, fieldId);
    await tx
      .update(memberProfileTable)
      .set({ fields: sql`${memberProfileTable.fields} - ${fieldId}::text` })
      .where(
        and(
          eq(memberProfileTable.workspaceId, workspaceId),
          sql`${memberProfileTable.fields} -> ${fieldId}::text is not null`,
        ),
      );
    await tx.delete(memberFieldTable).where(eq(memberFieldTable.id, fieldId));
  });
  await announce(caller, fieldId);
}
