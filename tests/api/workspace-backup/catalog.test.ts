import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  exportedColumns,
  toArchiveRow,
} from "../../../apps/api/src/workspace-backup/build";
import {
  BACKUP_CATALOG,
  NEVER_BACKED_UP,
  resolvedCatalog,
  schemaTables,
} from "../../../apps/api/src/workspace-backup/catalog";
import { backupShapes } from "../../../apps/api/src/workspace-backup/structure";
import { isSupportedColumn } from "../../../apps/api/src/workspace-backup/values";

// The backup's allow-list is the security boundary: these guards fail when
// a schema change would put a secret, a session or an unknown kind of value
// into an archive, or break the restore order.

// Column names that look like secrets but are not.
const LOOKS_SECRET_BUT_IS_NOT = new Set([
  "inspection_checklist.pass_score",
  "change_request_item.supersession_mode",
  // The hash of an imported file, so the same file is refused twice.
  "inventory_document.import_hash",
  // Whether an instruction step's check passed.
  "work_order_step_record.passed",
  "work_instruction_step_record.passed",
  // Whether a People profile field is private: a flag, not its value.
  "member_field.is_private",
  // A manager's notes on a profile: workspace data, restored with it.
  "member_profile.private_notes",
  // The percent of a course's quiz to get right.
  "training_course.pass_mark",
  // Whether a try at the quiz passed.
  "training_attempt.passed",
  // The hash of a configuration's answers, to find the same answers again.
  "item_configuration.answers_hash",
  // The checksum of an approved document's text, to prove it never changed.
  "controlled_document_revision.body_hash",
]);
const SECRET_LIKE =
  /pass|secret|token|api_?key|hash|session|credential|private|signing/i;

function exported(shape: ReturnType<typeof backupShapes>[number]) {
  const drop = new Set(shape.entry.drop ?? []);
  return shape.columns.filter((column) => !drop.has(column.name));
}

describe("workspace backup catalog", () => {
  const shapes = backupShapes();

  it("never writes down who sent an anonymous idea", () => {
    const entry = shapes.find((shape) => shape.name === "suggestion")?.entry;
    if (!entry) throw new Error("No suggestion table in the backup");
    const row = (anonymous: boolean) =>
      toArchiveRow(
        { id: "s1", title: "Idea", anonymous, createdBy: "u1" },
        entry,
        exportedColumns(entry),
      );
    expect(row(true)).toMatchObject({ title: "Idea", created_by: null });
    expect(row(false)).toMatchObject({ created_by: "u1" });
  });

  it("covers the core tables and lists each table once", () => {
    const names = BACKUP_CATALOG.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    for (const core of [
      "project",
      "task",
      "page",
      "whiteboard",
      "asset",
      "quality_issue",
      "maintenance_order",
    ]) {
      expect(names).toContain(core);
    }
  });

  it("names only tables that exist, unless optional", () => {
    const tables = schemaTables();
    for (const entry of BACKUP_CATALOG) {
      if (!entry.optional)
        expect(tables.has(entry.name), entry.name).toBe(true);
    }
    expect(resolvedCatalog().length).toBe(shapes.length);
  });

  it("never backs up accounts, sessions, keys, webhooks or integrations", () => {
    for (const shape of shapes) {
      expect(NEVER_BACKED_UP.has(shape.name), shape.name).toBe(false);
    }
    for (const name of [
      "user",
      "session",
      "account",
      "apikey",
      "workspace_webhook",
      "integration",
      "mcp_oauth_token",
      "workspace_member",
      "audit_log",
    ]) {
      expect(NEVER_BACKED_UP.has(name), name).toBe(true);
    }
  });

  it("carries no secret-like column", () => {
    for (const shape of shapes) {
      for (const column of exported(shape)) {
        const key = `${shape.name}.${column.name}`;
        if (LOOKS_SECRET_BUT_IS_NOT.has(key)) continue;
        expect(SECRET_LIKE.test(column.name), key).toBe(false);
      }
    }
  });

  it("drops public share tokens", () => {
    const byName = new Map(shapes.map((shape) => [shape.name, shape]));
    for (const table of ["page", "whiteboard"]) {
      const shape = byName.get(table);
      expect(shape).toBeDefined();
      const columns = exported(shape as NonNullable<typeof shape>).map(
        (column) => column.name,
      );
      expect(columns).not.toContain("public_token");
    }
  });

  it("only carries column types restore can check", () => {
    for (const shape of shapes) {
      for (const column of exported(shape)) {
        expect(isSupportedColumn(column), `${shape.name}.${column.name}`).toBe(
          true,
        );
      }
    }
  });

  it("names real columns for stored files", () => {
    for (const shape of shapes) {
      const file = shape.entry.file;
      if (!file) continue;
      for (const column of Object.values(file)) {
        if (typeof column !== "string") continue;
        expect(shape.byName.has(column), `${shape.name}.${column}`).toBe(true);
      }
    }
  });

  it("uses single-column foreign keys only", () => {
    for (const shape of shapes) {
      const config = getTableConfig(shape.entry.table);
      for (const foreignKey of config.foreignKeys) {
        expect(
          foreignKey.reference().columns.length,
          `${shape.name}: composite foreign key`,
        ).toBe(1);
      }
    }
  });

  it("orders every required parent before its children", () => {
    const position = new Map(shapes.map((shape, index) => [shape.name, index]));
    for (const shape of shapes) {
      for (const [columnName, ref] of shape.refs) {
        if (ref.kind !== "row" || !position.has(ref.table)) continue;
        const column = shape.byName.get(columnName);
        if (!column?.notNull || ref.table === shape.name) continue;
        expect(
          position.get(ref.table) ?? -1,
          `${shape.name}.${columnName} → ${ref.table}`,
        ).toBeLessThan(position.get(shape.name) ?? -1);
      }
    }
  });
});
