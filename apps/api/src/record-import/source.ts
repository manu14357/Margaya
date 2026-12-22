import { and, eq, inArray, sql } from "drizzle-orm";
import db from "../database";
import { recordImportSourceTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { Transaction } from "../utils/posting";
import { CodedError } from "./problems";

// Which record an import made from another system's number. An import of
// the same number again is skipped, so a file can be imported twice without
// doubling anything. A row whose record was deleted no longer counts, so
// importing the number again makes a new record.

export const sourceToken = (raw: string) => raw.trim().toLowerCase();

function chunks<Value>(values: readonly Value[], size = 1_000): Value[][] {
  const out: Value[][] = [];
  for (let index = 0; index < values.length; index += size) {
    out.push(values.slice(index, index + size));
  }
  return out;
}

/**
 * The records earlier imports made from these numbers, by lower-cased
 * number. `alive` answers which of the record ids still exist, with their
 * own number to show.
 */
export async function importedSources(input: {
  workspaceId: string;
  recordType: string;
  keys: readonly string[];
  alive: (ids: string[]) => Promise<Map<string, string>>;
  executor?: Executor;
}): Promise<Map<string, { recordId: string; number: string }>> {
  const executor = input.executor ?? db;
  const tokens = [...new Set(input.keys.map(sourceToken).filter(Boolean))];
  const found = new Map<string, { recordId: string; number: string }>();
  for (const part of chunks(tokens)) {
    const rows = await executor
      .select({
        sourceKey: recordImportSourceTable.sourceKey,
        recordId: recordImportSourceTable.recordId,
      })
      .from(recordImportSourceTable)
      .where(
        and(
          eq(recordImportSourceTable.workspaceId, input.workspaceId),
          eq(recordImportSourceTable.recordType, input.recordType),
          inArray(sql`lower(${recordImportSourceTable.sourceKey})`, part),
        ),
      );
    if (rows.length === 0) continue;
    const alive = await input.alive(rows.map((row) => row.recordId));
    for (const row of rows) {
      const number = alive.get(row.recordId);
      if (number !== undefined) {
        found.set(sourceToken(row.sourceKey), {
          recordId: row.recordId,
          number,
        });
      }
    }
  }
  return found;
}

const isUniqueViolation = (error: unknown) => {
  const raised = (error as { code?: string; cause?: { code?: string } }) ?? {};
  return (raised.cause?.code ?? raised.code) === "23505";
};

/**
 * Remembers the records made from these numbers, in the import's own
 * transaction. A number left by a deleted record is taken over; one another
 * import took meanwhile refuses the whole file.
 */
export async function rememberSources(
  tx: Transaction,
  input: {
    workspaceId: string;
    recordType: string;
    userId: string | null;
    made: readonly { sourceKey: string; recordId: string }[];
    alive: (ids: string[]) => Promise<Map<string, string>>;
  },
): Promise<void> {
  if (input.made.length === 0) return;
  const { workspaceId, recordType } = input;
  for (const part of chunks(input.made)) {
    const where = and(
      eq(recordImportSourceTable.workspaceId, workspaceId),
      eq(recordImportSourceTable.recordType, recordType),
      inArray(
        sql`lower(${recordImportSourceTable.sourceKey})`,
        part.map((row) => sourceToken(row.sourceKey)),
      ),
    );
    const earlier = await tx
      .select({
        id: recordImportSourceTable.id,
        recordId: recordImportSourceTable.recordId,
      })
      .from(recordImportSourceTable)
      .where(where)
      .for("update");
    if (earlier.length > 0) {
      // A live one was made by another import since the check.
      const alive = await input.alive(earlier.map((row) => row.recordId));
      if (earlier.some((row) => alive.has(row.recordId))) {
        throw new CodedError("list_changed_since_check", {}, undefined, 409);
      }
      // Rows left by deleted records are taken over.
      await tx.delete(recordImportSourceTable).where(where);
    }
    try {
      await tx.insert(recordImportSourceTable).values(
        part.map((row) => ({
          workspaceId,
          recordType,
          sourceKey: row.sourceKey.trim(),
          recordId: row.recordId,
          createdBy: input.userId,
        })),
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new CodedError("list_changed_since_check", {}, undefined, 409);
      }
      throw error;
    }
  }
}
