import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { failureModeTable } from "../database/schema";
import { publishEvent } from "../events";
import {
  type CheckedRow,
  type RecordImportDefinition,
  runRecordImport,
} from "../record-import";
import { isUniqueViolation } from "./refs";
import { FAILURE_MODE_TYPES, type FailureModeType, MAX_NAME } from "./types";

// Failure modes from CSV, on the shared record import. A row's name finds
// the failure mode (case ignored): a new name adds one, a known name updates
// its type and active flag when they differ, and an unchanged row is skipped.
// Blank or missing type and active cells leave the stored value.

const COLUMNS = [
  { key: "name", aliases: ["failure_mode"], required: true },
  { key: "type", aliases: ["failure_mode_type"] },
  { key: "active" },
] as const;
type Key = (typeof COLUMNS)[number]["key"];

export const MAX_FAILURE_MODE_IMPORT_ROWS = 500;

type Existing = {
  id: string;
  name: string;
  type: FailureModeType;
  active: boolean;
};
type Row = {
  name: string;
  existing: Existing | null;
  type: FailureModeType | null;
  active: boolean | null;
};
type Context = { workspaceId: string; byName: Map<string, Existing> };

function yesNo(raw: string): boolean | null | "bad" {
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  if (["yes", "y", "true", "1"].includes(value)) return true;
  if (["no", "n", "false", "0"].includes(value)) return false;
  return "bad";
}

function definition(userId: string): RecordImportDefinition<Key, Row, Context> {
  return {
    columns: COLUMNS,
    maxRows: MAX_FAILURE_MODE_IMPORT_ROWS,
    rowKey: (cells) => cells.name.replace(/\s+/g, " ").trim() || null,
    prepare: async (workspaceId) => {
      const rows = await db
        .select({
          id: failureModeTable.id,
          name: failureModeTable.name,
          type: failureModeTable.type,
          active: failureModeTable.active,
        })
        .from(failureModeTable)
        .where(eq(failureModeTable.workspaceId, workspaceId));
      return {
        workspaceId,
        byName: new Map(rows.map((row) => [row.name.toLowerCase(), row])),
      };
    },
    check: (cells, context) => {
      const problems: { column: string | null; message: string }[] = [];
      const name = cells.name.replace(/\s+/g, " ").trim();
      if (!name) problems.push({ column: "name", message: "Add a name" });
      else if (name.length > MAX_NAME) {
        problems.push({
          column: "name",
          message: `Names can be at most ${MAX_NAME} characters`,
        });
      }
      const typeText = cells.type.trim().toLowerCase();
      const type = typeText
        ? (FAILURE_MODE_TYPES.find((value) => value === typeText) ?? "bad")
        : null;
      if (type === "bad") {
        problems.push({
          column: "type",
          message: `Type must be one of ${FAILURE_MODE_TYPES.join(", ")}`,
        });
      }
      const active = yesNo(cells.active);
      if (active === "bad") {
        problems.push({ column: "active", message: "Use yes or no" });
      }
      if (problems.length > 0 || type === "bad" || active === "bad") {
        return { ok: false, problems };
      }
      const existing = context.byName.get(name.toLowerCase()) ?? null;
      const value = { name, existing, type, active };
      if (!existing) return { ok: true, action: "create", value };
      const differs =
        (type !== null && type !== existing.type) ||
        (active !== null && active !== existing.active);
      return { ok: true, action: differs ? "update" : "skip", value };
    },
    commit: async (rows: CheckedRow<Row>[], context) => {
      let created = 0;
      let updated = 0;
      try {
        await db.transaction(async (tx) => {
          for (const { value } of rows) {
            if (!value.existing) {
              await tx.insert(failureModeTable).values({
                workspaceId: context.workspaceId,
                name: value.name,
                type: value.type ?? "maintenance",
                active: value.active ?? true,
              });
              created += 1;
              continue;
            }
            await tx
              .update(failureModeTable)
              .set({
                ...(value.type !== null ? { type: value.type } : {}),
                ...(value.active !== null ? { active: value.active } : {}),
                updatedAt: new Date(),
              })
              .where(eq(failureModeTable.id, value.existing.id));
            updated += 1;
          }
        });
      } catch (error) {
        // Someone added a failure mode by one of these names meanwhile.
        if (isUniqueViolation(error)) {
          throw new HTTPException(409, {
            message:
              "Another failure mode took one of these names meanwhile. Check the file again.",
          });
        }
        throw error;
      }
      if (created + updated > 0) {
        await publishEvent("maintenance.failure_modes_changed", {
          workspaceId: context.workspaceId,
          userId,
        });
      }
      return { created, updated };
    },
  };
}

/** Checks the file, then writes every row in one transaction (unless dryRun). */
export function importFailureModes(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
}) {
  return runRecordImport(definition(input.userId), input);
}
