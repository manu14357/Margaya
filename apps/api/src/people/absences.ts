import { and, asc, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type AbsenceKind,
  memberAbsenceTable,
  memberProfileTable,
  staffingAssignmentTable,
  userTable,
  workCenterTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { bad, cleanNotes } from "../supplier/clean";
import type { Transaction } from "../utils/posting";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { type PeopleReader, plansAbsence, seesEmployment } from "./access";
import { departmentTreeIds } from "./departments";
import { assertPerson, isPersonSql } from "./members";
import { publishPeopleChange } from "./platform";
import { MAX_ABSENCE_DAYS, type PEOPLE_RECORD_EVENTS } from "./types";

// Days away. Everyone sees who is away and when, because work is planned on
// it; the kind and the note are for the person, their managers and people
// who manage people. Those same people write them. Nothing that leaves this
// folder (events, hints, the audit log) carries the kind or the note.

export const ABSENCE_NOT_FOUND = "Absence not found in this workspace";

type AbsenceRow = typeof memberAbsenceTable.$inferSelect;
export type AbsenceInput = {
  userId: string;
  startsOn: string;
  endsOn: string;
  /** Hours off on each day; null: the whole day. */
  hours?: string | null;
  kind: AbsenceKind;
  note?: string | null;
};

const daysIn = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
    86_400_000 +
  1;

const person = {
  id: userTable.id,
  name: userTable.name,
  image: userTable.image,
};

function shape(
  reader: PeopleReader,
  row: AbsenceRow,
  who: { id: string; name: string; image: string | null },
) {
  const sees = seesEmployment(reader, row.userId);
  return {
    id: row.id,
    person: { id: who.id, name: who.name, image: who.image },
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    hours: row.hours === null ? null : Number(row.hours),
    kind: sees ? row.kind : null,
    note: sees ? row.note : null,
    editable: plansAbsence(reader, row.userId),
  };
}

const profileJoin = and(
  eq(memberProfileTable.workspaceId, workspaceUserTable.workspaceId),
  eq(memberProfileTable.userId, workspaceUserTable.userId),
);

export async function listAbsences(
  reader: PeopleReader,
  query: {
    from: string;
    to: string;
    userId?: string;
    departmentId?: string;
    team?: boolean;
  },
) {
  const { workspaceId } = reader;
  const who = and(
    eq(workspaceUserTable.workspaceId, workspaceId),
    isPersonSql,
    query.userId ? eq(userTable.id, query.userId) : undefined,
    query.departmentId
      ? inArray(memberProfileTable.departmentId, [
          query.departmentId,
          ...(await departmentTreeIds(db, workspaceId, query.departmentId)),
        ])
      : undefined,
    query.team
      ? reader.team.size > 0
        ? inArray(userTable.id, [...reader.team])
        : sql`false`
      : undefined,
  );
  const absences = await db
    .select({ absence: memberAbsenceTable, person })
    .from(memberAbsenceTable)
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.workspaceId, memberAbsenceTable.workspaceId),
        eq(workspaceUserTable.userId, memberAbsenceTable.userId),
      ),
    )
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .leftJoin(memberProfileTable, profileJoin)
    .where(
      and(
        who,
        lte(memberAbsenceTable.startsOn, query.to),
        gte(memberAbsenceTable.endsOn, query.from),
      ),
    )
    .orderBy(
      asc(memberAbsenceTable.startsOn),
      asc(userTable.name),
      asc(memberAbsenceTable.id),
    );
  // Overtime is planned in Scheduling; without it there is none to show.
  const overtime = (await isWorkspaceAppEnabled(workspaceId, "scheduling"))
    ? await db
        .select({
          id: staffingAssignmentTable.id,
          day: staffingAssignmentTable.day,
          hours: staffingAssignmentTable.hours,
          workCenter: { id: workCenterTable.id, name: workCenterTable.name },
          person,
        })
        .from(staffingAssignmentTable)
        .innerJoin(
          workCenterTable,
          eq(workCenterTable.id, staffingAssignmentTable.workCenterId),
        )
        .innerJoin(
          workspaceUserTable,
          and(
            eq(
              workspaceUserTable.workspaceId,
              staffingAssignmentTable.workspaceId,
            ),
            eq(workspaceUserTable.userId, staffingAssignmentTable.userId),
          ),
        )
        .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
        .leftJoin(memberProfileTable, profileJoin)
        .where(
          and(
            who,
            eq(staffingAssignmentTable.overtime, true),
            gte(staffingAssignmentTable.day, query.from),
            lte(staffingAssignmentTable.day, query.to),
          ),
        )
        .orderBy(asc(staffingAssignmentTable.day), asc(userTable.name))
    : [];
  return {
    absences: absences.map((row) => shape(reader, row.absence, row.person)),
    overtime: overtime.map((row) => ({
      ...row,
      hours: row.hours === null ? null : Number(row.hours),
    })),
    /** Whether the reader has people of their own to filter by. */
    hasTeam: reader.team.size > 0,
  };
}

function assertMayPlan(reader: PeopleReader, userId: string) {
  if (!plansAbsence(reader, userId)) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
}

/** Dates in order, not too long, and not already away then. */
async function assertFree(
  tx: Transaction,
  workspaceId: string,
  absence: Pick<AbsenceRow, "userId" | "startsOn" | "endsOn"> & { id?: string },
) {
  if (absence.startsOn > absence.endsOn) {
    bad("endsOn: not before the first day");
  }
  if (daysIn(absence.startsOn, absence.endsOn) > MAX_ABSENCE_DAYS) {
    bad(`endsOn: at most ${MAX_ABSENCE_DAYS} days at once`);
  }
  // Two people never write the same person's days at the same moment.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`absence:${workspaceId}:${absence.userId}`}))`,
  );
  const [other] = await tx
    .select({
      from: memberAbsenceTable.startsOn,
      to: memberAbsenceTable.endsOn,
    })
    .from(memberAbsenceTable)
    .where(
      and(
        eq(memberAbsenceTable.workspaceId, workspaceId),
        eq(memberAbsenceTable.userId, absence.userId),
        lte(memberAbsenceTable.startsOn, absence.endsOn),
        gte(memberAbsenceTable.endsOn, absence.startsOn),
        absence.id ? ne(memberAbsenceTable.id, absence.id) : undefined,
      ),
    )
    .limit(1);
  if (other) {
    throw new HTTPException(409, {
      message:
        other.from === other.to
          ? `Already away on ${other.from}`
          : `Already away from ${other.from} to ${other.to}`,
    });
  }
}

type AbsenceEventName =
  | typeof PEOPLE_RECORD_EVENTS.absenceCreated
  | typeof PEOPLE_RECORD_EVENTS.absenceUpdated
  | typeof PEOPLE_RECORD_EVENTS.absenceDeleted;

async function announce(
  event: AbsenceEventName,
  row: AbsenceRow,
  actorId: string,
  name: string,
) {
  await publishPeopleChange({
    workspaceId: row.workspaceId,
    recordType: "absence",
    recordId: row.id,
  });
  await publishEvent(event, {
    workspaceId: row.workspaceId,
    userId: actorId,
    absenceId: row.id,
    personId: row.userId,
    name,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
  });
}

export async function createAbsence(reader: PeopleReader, input: AbsenceInput) {
  const { workspaceId } = reader;
  assertMayPlan(reader, input.userId);
  const who = await assertPerson(db, workspaceId, input.userId);
  const row = await db.transaction(async (tx) => {
    await assertFree(tx, workspaceId, input);
    const [created] = await tx
      .insert(memberAbsenceTable)
      .values({
        workspaceId,
        userId: input.userId,
        kind: input.kind,
        startsOn: input.startsOn,
        endsOn: input.endsOn,
        hours: input.hours ?? null,
        note: cleanNotes(input.note, "note", 1_000),
        createdBy: reader.userId,
      })
      .returning();
    if (!created) throw new Error("The absence was not saved");
    return created;
  });
  await announce("member_absence.created", row, reader.userId, who.name);
  return shape(reader, row, who);
}

async function lockAbsence(
  tx: Transaction,
  reader: PeopleReader,
  absenceId: string,
) {
  const [row] = await tx
    .select()
    .from(memberAbsenceTable)
    .where(
      and(
        eq(memberAbsenceTable.id, absenceId),
        eq(memberAbsenceTable.workspaceId, reader.workspaceId),
      ),
    )
    .limit(1)
    .for("update");
  if (!row) throw new HTTPException(404, { message: ABSENCE_NOT_FOUND });
  assertMayPlan(reader, row.userId);
  return row;
}

export async function updateAbsence(
  reader: PeopleReader,
  absenceId: string,
  patch: Partial<Omit<AbsenceInput, "userId">>,
) {
  const { workspaceId } = reader;
  const row = await db.transaction(async (tx) => {
    const current = await lockAbsence(tx, reader, absenceId);
    const next = { ...current, ...patch };
    await assertFree(tx, workspaceId, next);
    const [updated] = await tx
      .update(memberAbsenceTable)
      .set({
        kind: next.kind,
        startsOn: next.startsOn,
        endsOn: next.endsOn,
        hours: next.hours,
        note: cleanNotes(next.note, "note", 1_000),
      })
      .where(eq(memberAbsenceTable.id, absenceId))
      .returning();
    return updated ?? current;
  });
  const who = await assertPerson(db, workspaceId, row.userId);
  await announce("member_absence.updated", row, reader.userId, who.name);
  return shape(reader, row, who);
}

export async function deleteAbsence(reader: PeopleReader, absenceId: string) {
  const { workspaceId } = reader;
  const row = await db.transaction(async (tx) => {
    const current = await lockAbsence(tx, reader, absenceId);
    await tx
      .delete(memberAbsenceTable)
      .where(eq(memberAbsenceTable.id, absenceId));
    return current;
  });
  const who = await assertPerson(db, workspaceId, row.userId);
  await announce("member_absence.deleted", row, reader.userId, who.name);
}
