import { eq } from "drizzle-orm";
import type { ItemRow } from "../asset-register/service";
import db from "../database";
import {
  gaugeTable,
  registerItemTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import {
  type CellProblem,
  type CheckedRow,
  cellProblem,
  type RecordImportDefinition,
  runRecordImport,
} from "../record-import";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { upsertGauge } from "./gauges";
import { GAUGE_ROLES, type GaugeRole } from "./types";

// Gauges from CSV, on the shared record import. A gauge is an asset of the
// register, so each row names an asset by its code: an asset that is not a
// gauge yet becomes one, a gauge gets the role, interval and owner the row
// gives, and an unchanged row is skipped. The file's other columns (the
// list export's number, name, status, dates) are ignored, so an export
// imports back. Blank cells leave the stored value; calibrations are never
// imported, they are records of work done.

export const COLUMNS = [
  { key: "code", aliases: ["asset_code", "asset"], required: true },
  { key: "role", aliases: ["gauge_role"] },
  {
    key: "calibration_interval_days",
    aliases: ["interval_days", "calibration_interval", "interval"],
  },
  { key: "owner", aliases: ["owner_email"] },
] as const;
type Key = (typeof COLUMNS)[number]["key"];

export const MAX_GAUGE_IMPORT_ROWS = 500;
const MAX_INTERVAL_DAYS = 3650;

type GaugeFields = {
  gaugeRole: GaugeRole;
  calibrationIntervalDays: number;
  ownerId: string | null;
};
type Row = {
  item: ItemRow;
  body: Partial<GaugeFields>;
};
type Context = {
  items: Map<string, ItemRow>;
  gauges: Map<string, GaugeFields>;
  /** Members a gauge may belong to, by lower-case email and by name. */
  byEmail: Map<string, string>;
  byName: Map<string, string[]>;
};

function definition(userId: string): RecordImportDefinition<Key, Row, Context> {
  return {
    columns: COLUMNS,
    maxRows: MAX_GAUGE_IMPORT_ROWS,
    rowKey: (cells) => cells.code.trim() || null,
    prepare: async (workspaceId) => {
      const [items, gauges, members] = await Promise.all([
        db
          .select()
          .from(registerItemTable)
          .where(eq(registerItemTable.workspaceId, workspaceId)),
        db
          .select({
            registerItemId: gaugeTable.registerItemId,
            gaugeRole: gaugeTable.gaugeRole,
            calibrationIntervalDays: gaugeTable.calibrationIntervalDays,
            ownerId: gaugeTable.ownerId,
          })
          .from(gaugeTable)
          .where(eq(gaugeTable.workspaceId, workspaceId)),
        db
          .select({
            id: userTable.id,
            email: userTable.email,
            name: userTable.name,
          })
          .from(workspaceUserTable)
          .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
          .where(eq(workspaceUserTable.workspaceId, workspaceId)),
      ]);
      const assignable = await filterAssignableUsers(
        members.map((member) => member.id),
        workspaceId,
      );
      const byEmail = new Map<string, string>();
      const byName = new Map<string, string[]>();
      for (const member of members) {
        if (!assignable.has(member.id)) continue;
        byEmail.set(member.email.toLowerCase(), member.id);
        const name = member.name?.trim().toLowerCase();
        if (name) byName.set(name, [...(byName.get(name) ?? []), member.id]);
      }
      return {
        items: new Map(items.map((item) => [item.code.toLowerCase(), item])),
        gauges: new Map(
          gauges.map(({ registerItemId, ...fields }) => [
            registerItemId,
            fields as GaugeFields,
          ]),
        ),
        byEmail,
        byName,
      };
    },
    check: (cells, context) => {
      const problems: CellProblem[] = [];
      const code = cells.code.trim();
      const item = code ? context.items.get(code.toLowerCase()) : undefined;
      if (!code) problems.push(cellProblem("code", "required"));
      else if (!item) {
        problems.push(cellProblem("code", "not_found", { value: code }));
      } else if (item.kind !== "asset") {
        problems.push(
          cellProblem("code", "location_not_gauge", { value: code }),
        );
      }
      const body: Partial<GaugeFields> = {};
      const role = cells.role.trim().toLowerCase();
      if (role) {
        const known = GAUGE_ROLES.find((value) => value === role);
        if (known) body.gaugeRole = known;
        else {
          problems.push(
            cellProblem("role", "one_of", { options: GAUGE_ROLES.join(", ") }),
          );
        }
      }
      const interval = cells.calibration_interval_days.trim();
      if (interval) {
        const days = Number(interval);
        if (Number.isInteger(days) && days >= 1 && days <= MAX_INTERVAL_DAYS) {
          body.calibrationIntervalDays = days;
        } else {
          problems.push(
            cellProblem("calibration_interval_days", "whole_number", {
              min: 1,
              max: MAX_INTERVAL_DAYS,
            }),
          );
        }
      }
      const owner = cells.owner.trim().toLowerCase();
      if (owner) {
        const byEmail = context.byEmail.get(owner);
        const byName = context.byName.get(owner) ?? [];
        if (byEmail) body.ownerId = byEmail;
        else if (byName.length === 1) body.ownerId = byName[0] ?? null;
        else {
          problems.push(
            cellProblem(
              "owner",
              byName.length > 1 ? "member_ambiguous" : "member_unknown",
              { value: cells.owner.trim() },
            ),
          );
        }
      }
      if (problems.length > 0 || !item) return { ok: false, problems };
      const current = context.gauges.get(item.id);
      if (!current)
        return { ok: true, action: "create", value: { item, body } };
      const differs = (Object.keys(body) as (keyof GaugeFields)[]).some(
        (field) => body[field] !== current[field],
      );
      return {
        ok: true,
        action: differs ? "update" : "skip",
        value: { item, body },
      };
    },
    // Each gauge is written by the same code as "Make it a gauge" (its
    // number, history, calibration sync and event); every check ran first,
    // so a write fails only on a race, such as the asset being deleted.
    commit: async (rows: CheckedRow<Row>[]) => {
      let created = 0;
      let updated = 0;
      for (const { action, value } of rows) {
        await upsertGauge(value.item, userId, value.body);
        if (action === "create") created += 1;
        else updated += 1;
      }
      return { created, updated };
    },
  };
}

/** Checks the file, then makes or updates the gauges (unless dryRun). */
export function importGauges(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
}) {
  return runRecordImport(definition(input.userId), input);
}
