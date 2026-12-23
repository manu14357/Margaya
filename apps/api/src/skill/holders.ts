import { and, asc, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  memberProfileTable,
  memberSkillTable,
  recordAttachmentTable,
  skillTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { addDays } from "../lot/rules";
import { type PeopleReader, seesSkillProof } from "../people/access";
import { assertPerson, isPersonSql, peopleOf } from "../people/members";
import {
  publishPeopleChange,
  recordEvent,
  removeRecordData,
} from "../people/platform";
import {
  MEMBER_SKILL_RECORD_TYPE,
  type PEOPLE_RECORD_EVENTS,
  PERSON_NOT_FOUND,
  SKILL_RECORD_TYPE,
} from "../people/types";
import { bad, cleanNotes } from "../supplier/clean";
import type { Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { WORKS_ALONE } from "./rules";
import { type Caller, expiryWindow, loadSkill, skillState } from "./skills";

// Who has a skill. One row per person and skill: giving it again renews it.
// Everyone with skill:read sees the level and the dates, because work is
// planned on them; the note and the certificate are for the person, their
// managers and skill:update (people/access.ts).

export const HOLDER_NOT_FOUND = "This person doesn't have this skill";
const MAX_NOTE = 1_000;

export type HolderRow = typeof memberSkillTable.$inferSelect;
export type SkillGrant = {
  level?: number;
  trainedOn: string;
  /** Left out: worked out from how long the skill lasts. Null: for good. */
  expiresOn?: string | null;
  note?: string | null;
};

const filesSql = sql<number>`(
  select count(*)::int from ${recordAttachmentTable}
  where ${recordAttachmentTable.workspaceId} = ${memberSkillTable.workspaceId}
    and ${recordAttachmentTable.recordType} = ${MEMBER_SKILL_RECORD_TYPE}
    and ${recordAttachmentTable.recordId} = ${memberSkillTable.id}
)`;

async function holderRows(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      holder: memberSkillTable,
      files: filesSql,
      skill: {
        id: skillTable.id,
        name: skillTable.name,
        active: skillTable.active,
        validDays: skillTable.validDays,
      },
      person: {
        id: userTable.id,
        name: userTable.name,
        image: userTable.image,
        title: memberProfileTable.title,
      },
    })
    .from(memberSkillTable)
    .innerJoin(skillTable, eq(skillTable.id, memberSkillTable.skillId))
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.workspaceId, memberSkillTable.workspaceId),
        eq(workspaceUserTable.userId, memberSkillTable.userId),
      ),
    )
    .innerJoin(userTable, eq(userTable.id, memberSkillTable.userId))
    .leftJoin(
      memberProfileTable,
      and(
        eq(memberProfileTable.workspaceId, memberSkillTable.workspaceId),
        eq(memberProfileTable.userId, memberSkillTable.userId),
      ),
    )
    .where(
      and(eq(memberSkillTable.workspaceId, workspaceId), isPersonSql, where),
    )
    .orderBy(asc(userTable.name), asc(skillTable.name));
}

function shape(
  reader: PeopleReader,
  row: Awaited<ReturnType<typeof holderRows>>[number],
  window: { today: string; soon: string },
) {
  const proof = seesSkillProof(reader, row.holder.userId);
  return {
    id: row.holder.id,
    person: row.person,
    skill: row.skill,
    level: row.holder.level,
    trainedOn: row.holder.trainedOn,
    expiresOn: row.holder.expiresOn,
    state: skillState(row.holder.expiresOn, window),
    /** The reader may open the note and the certificate. */
    seesProof: proof,
    note: proof ? row.holder.note : null,
    files: proof ? row.files : null,
  };
}

export async function skillHolders(reader: PeopleReader, skillId: string) {
  await loadSkill(db, reader.workspaceId, skillId);
  const [rows, window] = await Promise.all([
    holderRows(reader.workspaceId, eq(memberSkillTable.skillId, skillId)),
    expiryWindow(reader.workspaceId),
  ]);
  return rows.map((row) => shape(reader, row, window));
}

export async function personSkills(reader: PeopleReader, userId: string) {
  await assertPerson(db, reader.workspaceId, userId);
  const [rows, window] = await Promise.all([
    holderRows(reader.workspaceId, eq(memberSkillTable.userId, userId)),
    expiryWindow(reader.workspaceId),
  ]);
  return rows.map((row) => shape(reader, row, window));
}

/** Skills that run out soon or already have, the earliest first. */
export async function expiringSkills(reader: PeopleReader) {
  const window = await expiryWindow(reader.workspaceId);
  const rows = await holderRows(
    reader.workspaceId,
    and(
      eq(skillTable.active, true),
      sql`${memberSkillTable.expiresOn} <= ${window.soon}`,
    ),
  );
  return rows
    .map((row) => shape(reader, row, window))
    .sort((a, b) => (a.expiresOn ?? "").localeCompare(b.expiresOn ?? ""));
}

export const MATRIX_PEOPLE = 500;

/** Everyone against every active skill. */
export async function skillMatrix(
  workspaceId: string,
  query: { departmentIds?: string[]; workCenterId?: string; siteId?: string },
) {
  const window = await expiryWindow(workspaceId);
  const [skills, people] = await Promise.all([
    db
      .select({ id: skillTable.id, name: skillTable.name })
      .from(skillTable)
      .where(
        and(
          eq(skillTable.workspaceId, workspaceId),
          eq(skillTable.active, true),
        ),
      )
      .orderBy(asc(sql`lower(${skillTable.name})`)),
    db
      .select({
        id: userTable.id,
        name: userTable.name,
        image: userTable.image,
        title: memberProfileTable.title,
      })
      .from(workspaceUserTable)
      .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
      .leftJoin(
        memberProfileTable,
        and(
          eq(memberProfileTable.workspaceId, workspaceUserTable.workspaceId),
          eq(memberProfileTable.userId, workspaceUserTable.userId),
        ),
      )
      .where(
        and(
          eq(workspaceUserTable.workspaceId, workspaceId),
          isPersonSql,
          query.departmentIds
            ? inArray(memberProfileTable.departmentId, query.departmentIds)
            : undefined,
          query.workCenterId
            ? eq(memberProfileTable.workCenterId, query.workCenterId)
            : undefined,
          query.siteId
            ? eq(memberProfileTable.siteId, query.siteId)
            : undefined,
        ),
      )
      .orderBy(asc(sql`lower(${userTable.name})`), asc(userTable.id))
      .limit(MATRIX_PEOPLE + 1),
  ]);
  const shown = people.slice(0, MATRIX_PEOPLE);
  const held =
    shown.length > 0
      ? await db
          .select({
            userId: memberSkillTable.userId,
            skillId: memberSkillTable.skillId,
            level: memberSkillTable.level,
            expiresOn: memberSkillTable.expiresOn,
          })
          .from(memberSkillTable)
          .where(
            and(
              eq(memberSkillTable.workspaceId, workspaceId),
              inArray(
                memberSkillTable.userId,
                shown.map((person) => person.id),
              ),
            ),
          )
      : [];
  const byPerson = new Map<string, typeof held>();
  for (const row of held) {
    byPerson.set(row.userId, [...(byPerson.get(row.userId) ?? []), row]);
  }
  return {
    skills,
    people: shown.map((person) => ({
      ...person,
      skills: (byPerson.get(person.id) ?? []).map((row) => ({
        skillId: row.skillId,
        level: row.level,
        expiresOn: row.expiresOn,
        state: skillState(row.expiresOn, window),
      })),
    })),
    truncated: people.length > MATRIX_PEOPLE,
  };
}

/**
 * Since when the skill is held without a gap. A renewal in time keeps the
 * first day, so work done before it still counts as qualified.
 */
export function heldSinceAfter(
  before: Pick<HolderRow, "heldSince" | "trainedOn" | "expiresOn"> | null,
  trainedOn: string,
): string {
  if (!before) return trainedOn;
  const since = before.heldSince ?? before.trainedOn;
  // Also a corrected date: an earlier day moves the beginning back.
  if (trainedOn <= since) return trainedOn;
  return before.expiresOn === null || trainedOn <= addDays(before.expiresOn, 1)
    ? since
    : trainedOn;
}

/** Gives the skill to one person, or renews or corrects what they have. */
export async function writeHolder(
  tx: Transaction,
  input: Caller & {
    skill: { id: string; name: string; validDays: number | null };
    person: { id: string; name: string };
    grant: SkillGrant;
    today: string;
  },
): Promise<{ row: HolderRow; isNew: boolean; changed: boolean }> {
  const { workspaceId, userId, skill, person, grant, today } = input;
  if (grant.trainedOn > today) {
    bad("trainedOn: a day in the future doesn't count yet");
  }
  const expiresOn =
    grant.expiresOn !== undefined
      ? grant.expiresOn
      : skill.validDays
        ? addDays(grant.trainedOn, skill.validDays)
        : null;
  if (expiresOn && expiresOn < grant.trainedOn) {
    bad("expiresOn: not before the training");
  }
  const note =
    grant.note === undefined
      ? undefined
      : cleanNotes(grant.note, "note", MAX_NOTE);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`member_skill:${skill.id}:${person.id}`}))`,
  );
  const [before] = await tx
    .select()
    .from(memberSkillTable)
    .where(
      and(
        eq(memberSkillTable.skillId, skill.id),
        eq(memberSkillTable.userId, person.id),
      ),
    )
    .limit(1);
  const level = grant.level ?? before?.level ?? WORKS_ALONE;
  const changed =
    !before ||
    before.level !== level ||
    before.trainedOn !== grant.trainedOn ||
    before.expiresOn !== expiresOn ||
    (note !== undefined && before.note !== note);
  if (before && !changed) return { row: before, isNew: false, changed };
  const values = {
    level,
    trainedOn: grant.trainedOn,
    heldSince: heldSinceAfter(before ?? null, grant.trainedOn),
    expiresOn,
    ...(note !== undefined && { note }),
    // A new last day gets its own notice.
    ...(before?.expiresOn !== expiresOn && { noticeOn: null }),
    grantedBy: userId,
  };
  const [row] = before
    ? await tx
        .update(memberSkillTable)
        .set(values)
        .where(eq(memberSkillTable.id, before.id))
        .returning()
    : await tx
        .insert(memberSkillTable)
        .values({
          ...values,
          workspaceId,
          skillId: skill.id,
          userId: person.id,
        })
        .returning();
  if (!row) throw new Error("The skill was not saved");
  // Level and dates are for everyone who reads skills; the note is not.
  await recordEvent(tx, {
    workspaceId,
    recordType: SKILL_RECORD_TYPE,
    recordId: skill.id,
    action: before ? "holder_changed" : "holder_added",
    actorId: userId,
    changes: {
      person: person.name,
      level,
      trainedOn: row.trainedOn,
      expiresOn: row.expiresOn,
    },
  });
  return { row, isNew: !before, changed };
}

export async function announceHolder(
  caller: Caller,
  event:
    | typeof PEOPLE_RECORD_EVENTS.skillGranted
    | typeof PEOPLE_RECORD_EVENTS.skillUpdated
    | typeof PEOPLE_RECORD_EVENTS.skillRemoved,
  skill: { id: string; name: string },
  person: { id: string; name: string },
  row: Pick<HolderRow, "id" | "level" | "expiresOn">,
) {
  await publishPeopleChange({
    workspaceId: caller.workspaceId,
    recordType: "skill",
    recordId: skill.id,
  });
  await publishEvent(event, {
    ...caller,
    memberSkillId: row.id,
    skillId: skill.id,
    skillName: skill.name,
    personId: person.id,
    personName: person.name,
    level: row.level,
    expiresOn: row.expiresOn,
  });
}

export async function grantSkill(
  caller: Caller,
  skillId: string,
  userIds: readonly string[],
  grant: SkillGrant,
): Promise<{ given: number; renewed: number }> {
  const { workspaceId } = caller;
  const ids = [...new Set(userIds)];
  const people = await peopleOf(db, workspaceId, ids);
  if (people.length !== ids.length) {
    throw new HTTPException(404, { message: PERSON_NOT_FOUND });
  }
  const today = await workspaceToday(workspaceId);
  const { skill, written } = await db.transaction(async (tx) => {
    const found = await loadSkill(tx, workspaceId, skillId);
    const done: (Awaited<ReturnType<typeof writeHolder>> & {
      person: (typeof people)[number];
    })[] = [];
    // One order for everyone, so two people giving skills never wait for
    // each other in a circle.
    for (const person of [...people].sort((a, b) => a.id.localeCompare(b.id))) {
      done.push({
        person,
        ...(await writeHolder(tx, {
          ...caller,
          skill: found,
          person,
          grant,
          today,
        })),
      });
    }
    return { skill: found, written: done };
  });
  for (const { row, isNew, changed, person } of written) {
    if (!changed) continue;
    await announceHolder(
      caller,
      isNew ? "member_skill.granted" : "member_skill.updated",
      skill,
      person,
      row,
    );
  }
  return {
    given: written.filter((one) => one.isNew).length,
    renewed: written.filter((one) => !one.isNew && one.changed).length,
  };
}

/** Takes the skill away, with its certificate files. */
export async function removeHolder(
  caller: Caller,
  skillId: string,
  personId: string,
) {
  const { workspaceId, userId } = caller;
  const person = await assertPerson(db, workspaceId, personId);
  const { skill, row } = await db.transaction(async (tx) => {
    const found = await loadSkill(tx, workspaceId, skillId);
    const [gone] = await tx
      .delete(memberSkillTable)
      .where(
        and(
          eq(memberSkillTable.skillId, skillId),
          eq(memberSkillTable.userId, personId),
        ),
      )
      .returning();
    if (!gone) throw new HTTPException(404, { message: HOLDER_NOT_FOUND });
    await removeRecordData(tx, {
      workspaceId,
      recordType: MEMBER_SKILL_RECORD_TYPE,
      recordId: gone.id,
    });
    await recordEvent(tx, {
      workspaceId,
      recordType: SKILL_RECORD_TYPE,
      recordId: skillId,
      action: "holder_removed",
      actorId: userId,
      changes: { person: person.name },
    });
    return { skill: found, row: gone };
  });
  await announceHolder(caller, "member_skill.removed", skill, person, row);
}

/** Who may do this work today, for lists that only need names. */
export async function holdersOf(
  executor: Executor,
  workspaceId: string,
  skillIds: readonly string[],
  onDate: string,
): Promise<{ skillId: string; userId: string; level: number }[]> {
  if (skillIds.length === 0) return [];
  return executor
    .select({
      skillId: memberSkillTable.skillId,
      userId: memberSkillTable.userId,
      level: memberSkillTable.level,
    })
    .from(memberSkillTable)
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.workspaceId, memberSkillTable.workspaceId),
        eq(workspaceUserTable.userId, memberSkillTable.userId),
      ),
    )
    .where(
      and(
        eq(memberSkillTable.workspaceId, workspaceId),
        inArray(memberSkillTable.skillId, [...skillIds]),
        or(
          sql`${memberSkillTable.expiresOn} is null`,
          sql`${memberSkillTable.expiresOn} >= ${onDate}`,
        ),
      ),
    );
}
