import { and, eq } from "drizzle-orm";
import db from "../database";
import {
  memberProfileTable,
  shiftTable,
  siteTable,
  workCenterTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import {
  type CellProblem,
  type CheckedRow,
  CodedError,
  cellProblem,
  type ImportCode,
  type ImportColumn,
  type ImportValues,
  type RecordImportDefinition,
  type RecordImportReport,
  runRecordImport,
  thrownProblem,
} from "../record-import";
import type { CellValue } from "../task-export/encoders/cell";
import type { PeopleReader } from "./access";
import { departmentNames, lockTree } from "./departments";
import {
  cleanFieldValue,
  type FieldValue,
  isDay,
  listMemberFields,
  type MemberField,
} from "./fields";
import { peopleOf } from "./members";
import { publishPeopleChange } from "./platform";
import {
  exportRows,
  type PeopleListQuery,
  type ProfilePatch,
  rethrowTaken,
  writeProfile,
} from "./profiles";
import { MAX_IMPORT_ROWS, PEOPLE_RECORD_EVENTS } from "./types";

// People data as CSV, for people:update only. The export and the import
// share their columns, so an exported file imports back unchanged.
//
// - A row names a member by email, or by employee number. The import never
//   invites anybody and never changes a name or an email.
// - A blank cell never clears a value.
// - An unknown department, site, shift, work center or manager is a problem
//   of that row, never made up.
// - Private notes are in neither file.

export const COLUMNS = [
  "email",
  "employee_number",
  "title",
  "department",
  "manager_email",
  "site",
  "shift",
  "work_center",
  "phone",
  "weekly_hours",
  "started_on",
] as const;
type Column = (typeof COLUMNS)[number] | `field_${string}`;

export const ALIASES: Partial<Record<(typeof COLUMNS)[number], string[]>> = {
  email: ["email_address", "e_mail"],
  employee_number: ["employee_no", "employee_id", "personnel_number"],
  title: ["job_title", "position"],
  department: ["department_name"],
  manager_email: ["manager"],
  work_center: ["workcenter", "station"],
  phone: ["work_phone", "telephone"],
  weekly_hours: ["hours_per_week"],
  started_on: ["start_date", "hired_on"],
};

const normal = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
const KNOWN = new Set([
  "name",
  ...COLUMNS,
  ...Object.values(ALIASES).flatMap((aliases) => aliases ?? []),
]);

/** The header of a custom field: its name, unless a column has it already. */
const fieldHeader = (field: Pick<MemberField, "label">) =>
  KNOWN.has(normal(field.label)) ? `field ${field.label}` : field.label;

export async function exportPeople(
  reader: PeopleReader,
  query: Omit<PeopleListQuery, "cursor" | "limit">,
  seesEmails: boolean,
): Promise<CellValue[][]> {
  const [rows, fields, people] = await Promise.all([
    exportRows(reader, query, seesEmails),
    listMemberFields(db, reader.workspaceId),
    peopleOf(db, reader.workspaceId),
  ]);
  const emails = new Map(people.map((person) => [person.id, person.email]));
  return [
    ["name", ...COLUMNS, ...fields.map(fieldHeader)],
    ...rows.map(({ open, guarded }) => [
      open.name,
      seesEmails || open.id === reader.userId ? open.email : null,
      guarded?.employeeNumber,
      open.title,
      open.departmentName,
      open.managerId && (seesEmails || open.managerId === reader.userId)
        ? (emails.get(open.managerId) ?? null)
        : null,
      open.siteName,
      open.shiftName,
      open.workCenterName,
      open.phone,
      guarded?.weeklyHours,
      guarded?.startedOn,
      ...fields.map((field) => guarded?.fields?.[field.id] ?? null),
    ]),
  ];
}

type Named = { id: string; name: string };
type Context = {
  byEmail: Map<string, Named>;
  byNumber: Map<string, string>;
  numberInFile: Map<string, string>;
  nameOf: Map<string, string>;
  departments: Map<string, Named>;
  sites: Map<string, Named>;
  /** By name; one name may be a shift of several sites. */
  shifts: Map<string, (Named & { siteId: string | null })[]>;
  workCenters: Map<string, Named>;
  siteOf: Map<string, string | null>;
  /** User id to manager id, as they are now. */
  managers: Map<string, string | null>;
};
type Row = { userId: string; patch: ProfilePatch };

const byName = <T extends Named>(rows: T[]) =>
  new Map(rows.map((row) => [row.name.toLowerCase(), row]));

async function loadManagers(executor: Executor, workspaceId: string) {
  const rows = await executor
    .select({
      userId: memberProfileTable.userId,
      managerId: memberProfileTable.managerId,
      siteId: memberProfileTable.siteId,
      employeeNumber: memberProfileTable.employeeNumber,
    })
    .from(memberProfileTable)
    .where(eq(memberProfileTable.workspaceId, workspaceId));
  return rows;
}

async function loadContext(workspaceId: string): Promise<Context> {
  const [people, departments, sites, shifts, workCenters, profiles] =
    await Promise.all([
      peopleOf(db, workspaceId),
      departmentNames(db, workspaceId),
      db
        .select({ id: siteTable.id, name: siteTable.name })
        .from(siteTable)
        .where(eq(siteTable.workspaceId, workspaceId)),
      db
        .select({
          id: shiftTable.id,
          name: shiftTable.name,
          siteId: shiftTable.siteId,
        })
        .from(shiftTable)
        .where(eq(shiftTable.workspaceId, workspaceId)),
      db
        .select({ id: workCenterTable.id, name: workCenterTable.name })
        .from(workCenterTable)
        .where(
          and(
            eq(workCenterTable.workspaceId, workspaceId),
            eq(workCenterTable.active, true),
          ),
        ),
      loadManagers(db, workspaceId),
    ]);
  const shiftNames: Context["shifts"] = new Map();
  for (const shift of shifts) {
    const key = shift.name.toLowerCase();
    shiftNames.set(key, [...(shiftNames.get(key) ?? []), shift]);
  }
  return {
    byEmail: new Map(
      people.map((person) => [person.email.toLowerCase(), person]),
    ),
    byNumber: new Map(
      profiles.flatMap((row) =>
        row.employeeNumber
          ? [[row.employeeNumber.toLowerCase(), row.userId] as const]
          : [],
      ),
    ),
    numberInFile: new Map(),
    nameOf: new Map(people.map((person) => [person.id, person.name])),
    departments,
    sites: byName(sites),
    shifts: shiftNames,
    workCenters: byName(workCenters),
    siteOf: new Map(profiles.map((row) => [row.userId, row.siteId])),
    managers: new Map(profiles.map((row) => [row.userId, row.managerId])),
  };
}

/** Someone who would end up above themselves, or null. */
export function managerLoop(
  managers: ReadonlyMap<string, string | null>,
  changed: Iterable<string>,
): string | null {
  for (const start of changed) {
    const seen = new Set<string>([start]);
    let above = managers.get(start) ?? null;
    while (above && !seen.has(above)) {
      seen.add(above);
      above = managers.get(above) ?? null;
    }
    if (above === start) return start;
  }
  return null;
}

function readField(field: MemberField, raw: string): FieldValue | null {
  if (field.type === "number") {
    return cleanFieldValue(field, Number(raw.replace(",", ".")));
  }
  if (field.type === "boolean") {
    const word = raw.toLowerCase();
    if (["true", "yes", "1"].includes(word)) return true;
    if (["false", "no", "0"].includes(word)) return false;
  }
  return cleanFieldValue(field, raw);
}

function checkRow(
  cells: Record<Column, string>,
  context: Context,
  fields: readonly MemberField[],
) {
  const problems: CellProblem[] = [];
  const refuse = (column: string, code: ImportCode, values?: ImportValues) => {
    problems.push(cellProblem(column, code, values));
  };
  const numbered = cells.employee_number
    ? context.byNumber.get(cells.employee_number.toLowerCase())
    : undefined;
  const userId = cells.email
    ? context.byEmail.get(cells.email.toLowerCase())?.id
    : numbered;
  if (!userId || !context.nameOf.has(userId)) {
    return {
      ok: false as const,
      problems: [
        cells.email
          ? cellProblem("email", "not_member", { value: cells.email })
          : cellProblem("employee_number", "member_missing"),
      ],
    };
  }
  const patch: ProfilePatch = {};
  if (cells.employee_number) {
    const key = cells.employee_number.toLowerCase();
    const other = numbered ?? context.numberInFile.get(key);
    if (other && other !== userId) {
      refuse("employee_number", "number_taken", {
        name: context.nameOf.get(other) ?? "",
        value: cells.employee_number,
      });
    }
    context.numberInFile.set(key, userId);
    patch.employeeNumber = cells.employee_number;
  }
  if (cells.title) patch.title = cells.title;
  if (cells.phone) patch.phone = cells.phone;
  const pick = (column: "department" | "site" | "work_center") => {
    const name = cells[column];
    if (!name) return undefined;
    const list =
      column === "department"
        ? context.departments
        : column === "site"
          ? context.sites
          : context.workCenters;
    const found = list.get(name.toLowerCase());
    if (!found) refuse(column, "not_found", { value: name });
    return found?.id;
  };
  const departmentId = pick("department");
  if (departmentId) patch.departmentId = departmentId;
  const siteId = pick("site");
  if (siteId) patch.siteId = siteId;
  const workCenterId = pick("work_center");
  if (workCenterId) patch.workCenterId = workCenterId;
  if (cells.shift) {
    const same = context.shifts.get(cells.shift.toLowerCase()) ?? [];
    const site = siteId ?? context.siteOf.get(userId) ?? null;
    const shift =
      same.find((one) => one.siteId === site) ??
      same.find((one) => one.siteId === null) ??
      (same.length === 1 ? same[0] : undefined);
    if (shift) patch.shiftId = shift.id;
    else {
      refuse("shift", same.length > 0 ? "shift_needs_site" : "not_found", {
        value: cells.shift,
      });
    }
  }
  if (cells.manager_email) {
    const manager = context.byEmail.get(cells.manager_email.toLowerCase());
    if (!manager) {
      refuse("manager_email", "not_member", { value: cells.manager_email });
    } else patch.managerId = manager.id;
  }
  if (cells.weekly_hours) {
    const hours = Number(cells.weekly_hours.replace(",", "."));
    if (!Number.isFinite(hours) || hours <= 0 || hours > 168) {
      refuse("weekly_hours", "number_range", { min: 0, max: 168 });
    } else patch.weeklyHours = hours.toFixed(2);
  }
  if (cells.started_on) {
    if (isDay(cells.started_on)) patch.startedOn = cells.started_on;
    else refuse("started_on", "not_date");
  }
  for (const field of fields) {
    const raw = cells[`field_${field.id}`];
    if (!raw) continue;
    try {
      const value = readField(field, raw);
      patch.fields = { ...patch.fields, [field.id]: value };
    } catch (error) {
      problems.push(thrownProblem(fieldHeader(field), error));
    }
  }
  if (problems.length > 0) return { ok: false as const, problems };
  return {
    ok: true as const,
    action:
      Object.keys(patch).length > 0 ? ("update" as const) : ("skip" as const),
    value: { userId, patch },
  };
}

async function commitRows(
  caller: { workspaceId: string; userId: string },
  rows: CheckedRow<Row>[],
  context: Context,
  definitions: readonly MemberField[],
) {
  const { workspaceId } = caller;
  let updated = 0;
  await db
    .transaction(async (tx) => {
      await lockTree(tx, workspaceId);
      const bosses = rows.filter(({ value }) => value.patch.managerId);
      if (bosses.length > 0) {
        // Judged as the file leaves everyone, whatever the order of its rows.
        const managers = new Map(
          (await loadManagers(tx, workspaceId)).map((row) => [
            row.userId,
            row.managerId,
          ]),
        );
        for (const { value } of bosses) {
          managers.set(value.userId, value.patch.managerId ?? null);
        }
        const loop = managerLoop(
          managers,
          bosses.map(({ value }) => value.userId),
        );
        if (loop) {
          throw new CodedError(
            "manager_loop",
            { name: context.nameOf.get(loop) ?? "" },
            undefined,
            422,
          );
        }
      }
      // Rows are locked in one order, so two imports can't block each other.
      for (const { value } of [...rows].sort((a, b) =>
        a.value.userId.localeCompare(b.value.userId),
      )) {
        const changed = await writeProfile(tx, {
          workspaceId,
          actorId: caller.userId,
          userId: value.userId,
          patch: value.patch,
          definitions,
          managersChecked: true,
        });
        if (changed) updated += 1;
      }
    })
    .catch(rethrowTaken);
  if (updated > 0) {
    await publishPeopleChange({
      workspaceId,
      recordType: "people",
      recordId: workspaceId,
    });
    await publishEvent(PEOPLE_RECORD_EVENTS.personImported, {
      ...caller,
      about: "profiles",
      updated,
    });
  }
  return { created: 0, updated };
}

export async function importPeople(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
}): Promise<RecordImportReport> {
  const fields = await listMemberFields(db, input.workspaceId);
  const columns: ImportColumn<Column>[] = [
    ...fields.map((field) => ({
      key: `field_${field.id}` as const,
      aliases: [fieldHeader(field)],
      yesNo: field.type === "boolean",
    })),
    ...COLUMNS.map((key) => ({ key, aliases: ALIASES[key] })),
  ];
  const wanted = new Map<string, string>();
  let seen: Context | null = null;
  const definition: RecordImportDefinition<Column, Row, Context> = {
    columns,
    maxRows: MAX_IMPORT_ROWS,
    rowKey: (cells) =>
      cells.email
        ? `email:${cells.email}`
        : cells.employee_number
          ? `number:${cells.employee_number}`
          : null,
    prepare: async (workspaceId) => {
      seen = await loadContext(workspaceId);
      return seen;
    },
    check: (cells, context) => {
      const result = checkRow(cells, context, fields);
      if (result.ok && result.value.patch.managerId) {
        wanted.set(result.value.userId, result.value.patch.managerId);
      }
      return result;
    },
    commit: (rows, context) =>
      commitRows(
        input,
        rows.filter(({ action }) => action === "update"),
        context,
        fields,
      ),
  };
  const report = await runRecordImport(definition, input);
  // What the commit refuses is in the dry run's report as well.
  const context = seen as Context | null;
  if (report.dryRun && report.problems.length === 0 && context) {
    const loop = managerLoop(
      new Map([...context.managers, ...wanted]),
      wanted.keys(),
    );
    if (loop) {
      report.problems.push({
        // Of the whole file: no single row is wrong.
        row: 0,
        ...cellProblem("manager_email", "manager_loop", {
          name: context.nameOf.get(loop) ?? "",
        }),
      });
    }
  }
  return report;
}
