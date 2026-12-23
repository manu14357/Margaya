import { and, asc, count, eq, ilike, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  recordFieldDefinitionTable,
  recordFieldValueTable,
  recordTagTable,
} from "../database/schema";
import { recordEvent } from "../record-event/service";
import {
  cleanOptions,
  cleanTags,
  fieldKeyOf,
  MAX_FIELDS_PER_TYPE,
  normalizeFieldValue,
  parseListValue,
  type RecordFieldType,
} from "./values";

// Custom fields and tags on app records. Definitions are per workspace and
// record type (settings, workspace:manage_settings); values and tags belong
// to one record and follow its update permission. The type of a field is
// fixed once created; required fields are enforced on every save.

export type RecordRef = {
  workspaceId: string;
  recordType: string;
  recordId: string;
};

type Definition = typeof recordFieldDefinitionTable.$inferSelect;

export function toDefinition(row: Definition) {
  return {
    id: row.id,
    recordType: row.recordType,
    key: row.key,
    name: row.name,
    type: row.type as RecordFieldType,
    options: row.options ?? [],
    required: row.required,
    position: row.position,
    active: row.active,
  };
}

export async function listFieldDefinitions(
  workspaceId: string,
  recordType: string,
  includeArchived = false,
) {
  const rows = await db
    .select()
    .from(recordFieldDefinitionTable)
    .where(
      and(
        eq(recordFieldDefinitionTable.workspaceId, workspaceId),
        eq(recordFieldDefinitionTable.recordType, recordType),
        includeArchived
          ? undefined
          : eq(recordFieldDefinitionTable.active, true),
      ),
    )
    .orderBy(
      asc(recordFieldDefinitionTable.position),
      asc(recordFieldDefinitionTable.createdAt),
    );
  return rows.map(toDefinition);
}

async function definitionOr404(
  workspaceId: string,
  recordType: string,
  fieldId: string,
) {
  const [row] = await db
    .select()
    .from(recordFieldDefinitionTable)
    .where(
      and(
        eq(recordFieldDefinitionTable.id, fieldId),
        eq(recordFieldDefinitionTable.workspaceId, workspaceId),
        eq(recordFieldDefinitionTable.recordType, recordType),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Field not found" });
  return row;
}

export async function createFieldDefinition(input: {
  workspaceId: string;
  recordType: string;
  name: string;
  type: RecordFieldType;
  options?: string[];
  required?: boolean;
  actorId: string;
}) {
  const options = cleanOptions(input.options ?? []);
  if (
    (input.type === "dropdown" || input.type === "multi_select") &&
    options.length === 0
  ) {
    throw new HTTPException(400, {
      message: "options: a list field needs at least one choice",
    });
  }
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`record-fields:${input.workspaceId}:${input.recordType}`}))`,
    );
    const existing = await tx
      .select({ key: recordFieldDefinitionTable.key })
      .from(recordFieldDefinitionTable)
      .where(
        and(
          eq(recordFieldDefinitionTable.workspaceId, input.workspaceId),
          eq(recordFieldDefinitionTable.recordType, input.recordType),
        ),
      );
    if (existing.length >= MAX_FIELDS_PER_TYPE) {
      throw new HTTPException(400, {
        message: `A record type can have at most ${MAX_FIELDS_PER_TYPE} fields`,
      });
    }
    const keys = new Set(existing.map((row) => row.key));
    const base = fieldKeyOf(input.name);
    let key = base;
    for (let n = 2; keys.has(key); n += 1) key = `${base}_${n}`;
    const [row] = await tx
      .insert(recordFieldDefinitionTable)
      .values({
        workspaceId: input.workspaceId,
        recordType: input.recordType,
        key,
        name: input.name.trim(),
        type: input.type,
        options:
          input.type === "dropdown" || input.type === "multi_select"
            ? options
            : [],
        required: Boolean(input.required),
        position: existing.length,
        createdBy: input.actorId,
      })
      .returning();
    if (!row) throw new Error("The field was not written");
    return toDefinition(row);
  });
}

export async function updateFieldDefinition(
  workspaceId: string,
  recordType: string,
  fieldId: string,
  patch: {
    name?: string;
    options?: string[];
    required?: boolean;
    active?: boolean;
    position?: number;
  },
) {
  const current = await definitionOr404(workspaceId, recordType, fieldId);
  const values: Partial<Definition> = {};
  if (patch.name !== undefined) values.name = patch.name.trim();
  if (patch.required !== undefined) values.required = patch.required;
  if (patch.active !== undefined) values.active = patch.active;
  if (patch.position !== undefined) values.position = patch.position;
  if (patch.options !== undefined) {
    if (current.type !== "dropdown" && current.type !== "multi_select") {
      throw new HTTPException(400, {
        message: "options: only dropdown and multi-select fields have choices",
      });
    }
    const options = cleanOptions(patch.options);
    if (options.length === 0) {
      throw new HTTPException(400, {
        message: "options: a list field needs at least one choice",
      });
    }
    const removed = (current.options ?? []).filter(
      (option) => !options.includes(option),
    );
    if (
      removed.length > 0 &&
      (await optionInUse(fieldId, current.type, removed))
    ) {
      throw new HTTPException(409, {
        message: "options: a removed choice is still used by records",
      });
    }
    values.options = options;
  }
  if (Object.keys(values).length === 0) return toDefinition(current);
  const [row] = await db
    .update(recordFieldDefinitionTable)
    .set(values)
    .where(eq(recordFieldDefinitionTable.id, fieldId))
    .returning();
  if (!row) throw new HTTPException(404, { message: "Field not found" });
  return toDefinition(row);
}

async function optionInUse(
  fieldId: string,
  type: string,
  removed: readonly string[],
): Promise<boolean> {
  const rows = await db
    .select({ value: recordFieldValueTable.value })
    .from(recordFieldValueTable)
    .where(eq(recordFieldValueTable.definitionId, fieldId));
  return rows.some((row) =>
    type === "multi_select"
      ? parseListValue(row.value).some((item) => removed.includes(item))
      : removed.includes(row.value),
  );
}

/** Deletes the field and every record's value of it. */
export async function deleteFieldDefinition(
  workspaceId: string,
  recordType: string,
  fieldId: string,
) {
  const deleted = await db
    .delete(recordFieldDefinitionTable)
    .where(
      and(
        eq(recordFieldDefinitionTable.id, fieldId),
        eq(recordFieldDefinitionTable.workspaceId, workspaceId),
        eq(recordFieldDefinitionTable.recordType, recordType),
      ),
    )
    .returning({ id: recordFieldDefinitionTable.id });
  return deleted.length > 0;
}

/** The record's active fields with their values, in field order. */
export async function readFieldValues(ref: RecordRef) {
  const definitions = await listFieldDefinitions(
    ref.workspaceId,
    ref.recordType,
  );
  if (definitions.length === 0) return [];
  const values = await db
    .select({
      definitionId: recordFieldValueTable.definitionId,
      value: recordFieldValueTable.value,
    })
    .from(recordFieldValueTable)
    .where(
      and(
        eq(recordFieldValueTable.workspaceId, ref.workspaceId),
        eq(recordFieldValueTable.recordType, ref.recordType),
        eq(recordFieldValueTable.recordId, ref.recordId),
      ),
    );
  const byId = new Map(values.map((row) => [row.definitionId, row.value]));
  return definitions.map((definition) => ({
    ...definition,
    value: byId.get(definition.id) ?? null,
  }));
}

/**
 * Saves the values sent (others keep theirs) in one transaction with one
 * history entry. Unknown or archived fields, invalid values and clearing a
 * required field answer 400. Returns the changed fields by name.
 */
export async function setFieldValues(
  ref: RecordRef,
  sent: Record<string, string | null>,
  actorId: string,
) {
  const ids = Object.keys(sent);
  if (ids.length === 0) return {};
  return db.transaction(async (tx) => {
    const definitions = await tx
      .select()
      .from(recordFieldDefinitionTable)
      .where(
        and(
          eq(recordFieldDefinitionTable.workspaceId, ref.workspaceId),
          eq(recordFieldDefinitionTable.recordType, ref.recordType),
          inArray(recordFieldDefinitionTable.id, ids),
          eq(recordFieldDefinitionTable.active, true),
        ),
      );
    const byId = new Map(definitions.map((row) => [row.id, row]));
    const current = await tx
      .select({
        definitionId: recordFieldValueTable.definitionId,
        value: recordFieldValueTable.value,
      })
      .from(recordFieldValueTable)
      .where(
        and(
          eq(recordFieldValueTable.recordType, ref.recordType),
          eq(recordFieldValueTable.recordId, ref.recordId),
          inArray(recordFieldValueTable.definitionId, ids),
        ),
      )
      .for("update");
    const before = new Map(current.map((row) => [row.definitionId, row.value]));
    const changes: Record<string, { from: string | null; to: string | null }> =
      {};
    for (const [id, raw] of Object.entries(sent)) {
      const definition = byId.get(id);
      if (!definition) {
        throw new HTTPException(400, {
          message: `values.${id}: unknown field`,
        });
      }
      const result = normalizeFieldValue(
        { type: definition.type, options: definition.options ?? [] },
        raw ?? "",
      );
      if (!result.ok) {
        throw new HTTPException(400, {
          message: `${definition.name}: ${result.error}`,
        });
      }
      if (result.value === "" && definition.required) {
        throw new HTTPException(400, {
          message: `${definition.name}: required`,
        });
      }
      const previous = before.get(id) ?? null;
      const next = result.value === "" ? null : result.value;
      if (previous === next) continue;
      if (next === null) {
        await tx
          .delete(recordFieldValueTable)
          .where(
            and(
              eq(recordFieldValueTable.recordType, ref.recordType),
              eq(recordFieldValueTable.recordId, ref.recordId),
              eq(recordFieldValueTable.definitionId, id),
            ),
          );
      } else {
        await tx
          .insert(recordFieldValueTable)
          .values({ ...ref, definitionId: id, value: next, updatedBy: actorId })
          .onConflictDoUpdate({
            target: [
              recordFieldValueTable.recordType,
              recordFieldValueTable.recordId,
              recordFieldValueTable.definitionId,
            ],
            set: { value: next, updatedBy: actorId },
          });
      }
      changes[definition.name] = { from: previous, to: next };
    }
    if (Object.keys(changes).length > 0) {
      await recordEvent(tx, {
        ...ref,
        action: "fields_updated",
        actorId,
        changes,
      });
    }
    return changes;
  });
}

// --- tags --------------------------------------------------------------------

export async function readTags(ref: RecordRef): Promise<string[]> {
  const rows = await db
    .select({ name: recordTagTable.name })
    .from(recordTagTable)
    .where(
      and(
        eq(recordTagTable.workspaceId, ref.workspaceId),
        eq(recordTagTable.recordType, ref.recordType),
        eq(recordTagTable.recordId, ref.recordId),
      ),
    )
    .orderBy(asc(recordTagTable.createdAt), asc(recordTagTable.name));
  return rows.map((row) => row.name);
}

/** Replaces the record's tags; returns those added and removed. */
export async function setTags(
  ref: RecordRef,
  tags: readonly string[],
  actorId: string,
) {
  const next = cleanTags(tags);
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`record-tags:${ref.recordType}:${ref.recordId}`}))`,
    );
    const current = await tx
      .select({ name: recordTagTable.name })
      .from(recordTagTable)
      .where(
        and(
          eq(recordTagTable.workspaceId, ref.workspaceId),
          eq(recordTagTable.recordType, ref.recordType),
          eq(recordTagTable.recordId, ref.recordId),
        ),
      );
    const lower = (list: readonly string[]) =>
      new Set(list.map((tag) => tag.toLowerCase()));
    const had = lower(current.map((row) => row.name));
    const keep = lower(next);
    const removed = current
      .map((row) => row.name)
      .filter((name) => !keep.has(name.toLowerCase()));
    const added = next.filter((name) => !had.has(name.toLowerCase()));
    if (removed.length > 0) {
      await tx
        .delete(recordTagTable)
        .where(
          and(
            eq(recordTagTable.recordType, ref.recordType),
            eq(recordTagTable.recordId, ref.recordId),
            inArray(recordTagTable.name, removed),
          ),
        );
    }
    if (added.length > 0) {
      await tx
        .insert(recordTagTable)
        .values(added.map((name) => ({ ...ref, name, createdBy: actorId })))
        .onConflictDoNothing();
    }
    if (added.length > 0 || removed.length > 0) {
      await recordEvent(tx, {
        ...ref,
        action: "tags_updated",
        actorId,
        changes: { tags: { from: current.map((row) => row.name), to: next } },
      });
    }
    return { added, removed, tags: next };
  });
}

/** The workspace's tags of a record type, most used first. */
export async function tagSuggestions(
  workspaceId: string,
  recordType: string,
  text?: string,
): Promise<string[]> {
  const words = text?.trim();
  const rows = await db
    .select({
      name: sql<string>`min(${recordTagTable.name})`,
      uses: count(),
    })
    .from(recordTagTable)
    .where(
      and(
        eq(recordTagTable.workspaceId, workspaceId),
        eq(recordTagTable.recordType, recordType),
        words
          ? ilike(
              recordTagTable.name,
              `%${words.replace(/[\\%_]/g, (char) => `\\${char}`)}%`,
            )
          : undefined,
      ),
    )
    .groupBy(sql`lower(${recordTagTable.name})`)
    .orderBy(sql`count(*) desc`, sql`min(${recordTagTable.name})`)
    .limit(50);
  return rows.map((row) => row.name);
}
