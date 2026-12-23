import { asc, eq } from "drizzle-orm";
import db from "../database";
import { memberSkillTable, userTable } from "../database/schema";
import { publishEvent } from "../events";
import { type PeopleReader, seesSkillProof } from "../people/access";
import { isDay } from "../people/fields";
import { peopleOf } from "../people/members";
import { publishPeopleChange } from "../people/platform";
import { MAX_IMPORT_ROWS, PEOPLE_RECORD_EVENTS } from "../people/types";
import {
  type CellProblem,
  type CheckedRow,
  cellProblem,
  type ImportCode,
  type ImportColumn,
  type ImportValues,
  type RecordImportDefinition,
  type RecordImportReport,
  runRecordImport,
} from "../record-import";
import type { CellValue } from "../task-export/encoders/cell";
import { workspaceToday } from "../utils/timezone";
import { type SkillGrant, writeHolder } from "./holders";
import { listSkills, skillNames } from "./skills";

// Who has which skill, as CSV: one row per person and skill. The export and
// the import share their columns. The import gives, renews and corrects; it
// never takes a skill away, makes up a skill or invites anybody. The note is
// in the file only where the reader may see it.

const COLUMNS = [
  "email",
  "skill",
  "level",
  "trained_on",
  "expires_on",
  "note",
] as const;
type Column = (typeof COLUMNS)[number];

export const IMPORT_COLUMNS: readonly ImportColumn<Column>[] = [
  { key: "email", required: true, aliases: ["email_address"] },
  {
    key: "skill",
    required: true,
    aliases: ["skill_name", "qualification", "ability"],
  },
  { key: "level" },
  { key: "trained_on", aliases: ["trained", "training_date", "since"] },
  { key: "expires_on", aliases: ["expires", "valid_until", "expiry_date"] },
  { key: "note", aliases: ["notes", "comment"] },
];

export async function exportSkills(
  reader: PeopleReader,
  seesEmails: boolean,
): Promise<CellValue[][]> {
  const [{ skills }, people, held] = await Promise.all([
    listSkills(reader.workspaceId),
    peopleOf(db, reader.workspaceId),
    db
      .select()
      .from(memberSkillTable)
      .innerJoin(userTable, eq(userTable.id, memberSkillTable.userId))
      .where(eq(memberSkillTable.workspaceId, reader.workspaceId))
      .orderBy(asc(userTable.name), asc(memberSkillTable.createdAt)),
  ]);
  const skillOf = new Map(skills.map((skill) => [skill.id, skill.name]));
  const personOf = new Map(people.map((person) => [person.id, person]));
  return [
    ["name", ...COLUMNS],
    ...held.flatMap(({ member_skill: row }) => {
      const person = personOf.get(row.userId);
      if (!person) return [];
      return [
        [
          person.name,
          seesEmails || person.id === reader.userId ? person.email : null,
          skillOf.get(row.skillId) ?? null,
          row.level,
          row.trainedOn,
          row.expiresOn,
          seesSkillProof(reader, row.userId) ? row.note : null,
        ],
      ];
    }),
  ];
}

type Person = { id: string; name: string };
type Skill = { id: string; name: string; validDays: number | null };
type Context = {
  today: string;
  people: Map<string, Person>;
  skills: Map<string, Skill>;
  held: Map<string, { trainedOn: string; expiresOn: string | null }>;
};
type Row = { person: Person; skill: Skill; grant: SkillGrant };

const pairKey = (userId: string, skillId: string) => `${userId}:${skillId}`;

async function loadContext(workspaceId: string): Promise<Context> {
  const [today, people, skills, held] = await Promise.all([
    workspaceToday(workspaceId),
    peopleOf(db, workspaceId),
    skillNames(db, workspaceId),
    db
      .select()
      .from(memberSkillTable)
      .where(eq(memberSkillTable.workspaceId, workspaceId)),
  ]);
  return {
    today,
    people: new Map(
      people.map((person) => [person.email.toLowerCase(), person]),
    ),
    skills,
    held: new Map(held.map((row) => [pairKey(row.userId, row.skillId), row])),
  };
}

function checkRow(cells: Record<Column, string>, context: Context) {
  const problems: CellProblem[] = [];
  const refuse = (column: Column, code: ImportCode, values?: ImportValues) =>
    problems.push(cellProblem(column, code, values));
  const person = context.people.get(cells.email.toLowerCase());
  if (!person) {
    if (cells.email) refuse("email", "not_member", { value: cells.email });
    else refuse("email", "required");
  }
  const skill = context.skills.get(cells.skill.toLowerCase());
  if (!skill) {
    if (cells.skill) refuse("skill", "not_found", { value: cells.skill });
    else refuse("skill", "required");
  }
  if (cells.level && !["1", "2", "3"].includes(cells.level)) {
    refuse("level", "skill_level");
  }
  const before =
    person && skill
      ? context.held.get(pairKey(person.id, skill.id))
      : undefined;
  const trainedOn = cells.trained_on || before?.trainedOn || "";
  if (!trainedOn) refuse("trained_on", "required");
  else if (!isDay(trainedOn)) refuse("trained_on", "not_date");
  else if (trainedOn > context.today) {
    refuse("trained_on", "future_day");
  }
  if (cells.expires_on && !isDay(cells.expires_on)) {
    refuse("expires_on", "not_date");
  } else if (cells.expires_on && cells.expires_on < trainedOn) {
    refuse("expires_on", "before_training");
  }
  if (cells.note.length > 1_000) refuse("note", "too_long", { max: 1_000 });
  if (problems.length > 0 || !person || !skill) {
    return { ok: false as const, problems };
  }
  const grant: SkillGrant = {
    trainedOn,
    ...(cells.level && { level: Number(cells.level) }),
    ...(cells.note && { note: cells.note }),
    // Blank: as it is for the same training, else worked out again.
    ...(cells.expires_on
      ? { expiresOn: cells.expires_on }
      : before?.trainedOn === trainedOn
        ? { expiresOn: before.expiresOn }
        : {}),
  };
  return {
    ok: true as const,
    action: before ? ("update" as const) : ("create" as const),
    value: { person, skill, grant },
  };
}

async function commitRows(
  caller: { workspaceId: string; userId: string },
  rows: CheckedRow<Row>[],
  context: Context,
) {
  const { workspaceId } = caller;
  let created = 0;
  let updated = 0;
  await db.transaction(async (tx) => {
    // One order, so two imports can't block each other.
    for (const { value } of [...rows].sort((a, b) =>
      pairKey(a.value.person.id, a.value.skill.id).localeCompare(
        pairKey(b.value.person.id, b.value.skill.id),
      ),
    )) {
      const { isNew, changed } = await writeHolder(tx, {
        ...caller,
        ...value,
        today: context.today,
      });
      if (isNew) created += 1;
      else if (changed) updated += 1;
    }
  });
  if (created + updated > 0) {
    await publishPeopleChange({
      workspaceId,
      recordType: "skill",
      recordId: workspaceId,
    });
    await publishEvent(PEOPLE_RECORD_EVENTS.personImported, {
      ...caller,
      about: "skills",
      created,
      updated,
    });
  }
  return { created, updated };
}

export function importSkills(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
}): Promise<RecordImportReport> {
  const definition: RecordImportDefinition<Column, Row, Context> = {
    columns: IMPORT_COLUMNS,
    maxRows: MAX_IMPORT_ROWS,
    rowKey: (cells) =>
      cells.email && cells.skill ? `${cells.email}:${cells.skill}` : null,
    prepare: loadContext,
    check: checkRow,
    commit: (rows, context) =>
      commitRows(
        { workspaceId: input.workspaceId, userId: input.userId },
        rows,
        context,
      ),
  };
  return runRecordImport(definition, input);
}
