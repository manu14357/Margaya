import { and, asc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  departmentTable,
  memberAbsenceTable,
  memberProfileTable,
  shiftTable,
  siteTable,
  userTable,
  workCenterTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { diffFields } from "../record-event";
import { escapeLikePattern } from "../search/like-pattern";
import {
  bad,
  cleanLine,
  cleanNotes,
  isUniqueViolation,
} from "../supplier/clean";
import type { Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { type PeopleReader, seesEmployment, seesField } from "./access";
import { assertDepartment, departmentTreeIds, lockTree } from "./departments";
import {
  cleanFieldValue,
  type FieldValue,
  listMemberFields,
  type MemberField,
} from "./fields";
import { assertPerson, isPersonSql } from "./members";
import { publishPeopleChange, recordEvent } from "./platform";
import { managedUserIds } from "./service";
import { assertShift, assertSite, WORK_CENTER_NOT_FOUND } from "./shifts";
import {
  MAX_NAME,
  MAX_PRIVATE_NOTES,
  PEOPLE_RECORD_EVENTS,
  PERSON_NOT_FOUND,
  PERSON_RECORD_TYPE,
} from "./types";

// The directory and a person's profile. A profile is made the first time
// someone fills one in, never by being invited. What each reader gets is
// decided in access.ts.

export type PeopleListQuery = {
  q?: string;
  departmentId?: string;
  siteId?: string;
  shiftId?: string;
  workCenterId?: string;
  /** Only the reader's own people. */
  team?: boolean;
  away?: boolean;
  cursor?: string;
  limit: number;
};

const profileJoin = and(
  eq(memberProfileTable.workspaceId, workspaceUserTable.workspaceId),
  eq(memberProfileTable.userId, workspaceUserTable.userId),
);

/** The manager while they are in the workspace. */
const managerSql = (field: "id" | "name" | "image") =>
  sql<string | null>`(
    select "boss".${sql.raw(`"${field}"`)} from "user" as "boss"
    inner join ${workspaceUserTable} as "boss_in"
      on "boss_in"."user_id" = "boss"."id"
      and "boss_in"."workspace_id" = ${memberProfileTable.workspaceId}
    where "boss"."id" = ${memberProfileTable.managerId} limit 1
  )`;

const awaySql = (today: string) => sql<boolean>`exists (
  select 1 from ${memberAbsenceTable}
  where ${memberAbsenceTable.workspaceId} = ${workspaceUserTable.workspaceId}
    and ${memberAbsenceTable.userId} = ${workspaceUserTable.userId}
    and ${memberAbsenceTable.startsOn} <= ${today}
    and ${memberAbsenceTable.endsOn} >= ${today}
)`;

const publicColumns = (today: string) => ({
  id: userTable.id,
  name: userTable.name,
  email: userTable.email,
  image: userTable.image,
  title: memberProfileTable.title,
  phone: memberProfileTable.phone,
  departmentId: departmentTable.id,
  departmentName: departmentTable.name,
  siteId: siteTable.id,
  siteName: siteTable.name,
  shiftId: shiftTable.id,
  shiftName: shiftTable.name,
  shiftStart: shiftTable.startTime,
  shiftEnd: shiftTable.endTime,
  workCenterId: workCenterTable.id,
  workCenterName: workCenterTable.name,
  managerId: managerSql("id"),
  managerName: managerSql("name"),
  managerImage: managerSql("image"),
  awayToday: awaySql(today),
});

/** Columns access.ts does not give to everyone. */
const guardedColumns = {
  employeeNumber: memberProfileTable.employeeNumber,
  startedOn: memberProfileTable.startedOn,
  weeklyHours: memberProfileTable.weeklyHours,
  privateNotes: memberProfileTable.privateNotes,
  fields: memberProfileTable.fields,
};

const selectPeople = (executor: Executor, today: string) =>
  executor
    .select({ open: publicColumns(today), guarded: guardedColumns })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .leftJoin(memberProfileTable, profileJoin)
    .leftJoin(
      departmentTable,
      eq(departmentTable.id, memberProfileTable.departmentId),
    )
    .leftJoin(siteTable, eq(siteTable.id, memberProfileTable.siteId))
    .leftJoin(shiftTable, eq(shiftTable.id, memberProfileTable.shiftId))
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, memberProfileTable.workCenterId),
    );

type PersonRow = Awaited<ReturnType<typeof selectPeople>>[number];

const named = (id: string | null, name: string | null) =>
  id ? { id, name: name ?? "" } : null;

function shape(
  { open }: PersonRow,
  reader: Pick<PeopleReader, "userId">,
  seesEmails: boolean,
) {
  return {
    id: open.id,
    name: open.name,
    image: open.image,
    email: seesEmails || open.id === reader.userId ? open.email : null,
    title: open.title,
    phone: open.phone,
    department: named(open.departmentId, open.departmentName),
    site: named(open.siteId, open.siteName),
    shift: open.shiftId
      ? {
          id: open.shiftId,
          name: open.shiftName ?? "",
          startTime: open.shiftStart ?? "",
          endTime: open.shiftEnd ?? "",
        }
      : null,
    workCenter: named(open.workCenterId, open.workCenterName),
    manager: open.managerId
      ? {
          id: open.managerId,
          name: open.managerName ?? "",
          image: open.managerImage,
        }
      : null,
    awayToday: open.awayToday,
  };
}

const encodeCursor = (row: { name: string; id: string }) =>
  Buffer.from(JSON.stringify([row.name, row.id])).toString("base64url");

function decodeCursor(raw: string): [string, string] {
  try {
    const [name, id] = JSON.parse(Buffer.from(raw, "base64url").toString());
    if (typeof name === "string" && typeof id === "string") return [name, id];
  } catch {
    // Falls through to the 400.
  }
  return bad("cursor: not valid");
}

/** SQL: the people who match the query and the reader may find by it. */
export async function peopleFilter(
  reader: PeopleReader,
  query: Omit<PeopleListQuery, "cursor" | "limit">,
  seesEmails: boolean,
  today: string,
): Promise<SQL | undefined> {
  const { workspaceId } = reader;
  const pattern = query.q ? `%${escapeLikePattern(query.q)}%` : null;
  return and(
    eq(workspaceUserTable.workspaceId, workspaceId),
    isPersonSql,
    pattern
      ? or(
          ilike(userTable.name, pattern),
          ilike(memberProfileTable.title, pattern),
          ilike(departmentTable.name, pattern),
          // A match on a field the reader can't see would give it away.
          seesEmails ? ilike(userTable.email, pattern) : undefined,
          reader.manages
            ? ilike(memberProfileTable.employeeNumber, pattern)
            : undefined,
        )
      : undefined,
    query.departmentId
      ? inArray(memberProfileTable.departmentId, [
          query.departmentId,
          ...(await departmentTreeIds(db, workspaceId, query.departmentId)),
        ])
      : undefined,
    query.siteId ? eq(memberProfileTable.siteId, query.siteId) : undefined,
    query.shiftId ? eq(memberProfileTable.shiftId, query.shiftId) : undefined,
    query.workCenterId
      ? eq(memberProfileTable.workCenterId, query.workCenterId)
      : undefined,
    query.team
      ? reader.team.size > 0
        ? inArray(userTable.id, [...reader.team])
        : sql`false`
      : undefined,
    query.away ? awaySql(today) : undefined,
  );
}

export async function listPeople(
  reader: PeopleReader,
  query: PeopleListQuery,
  seesEmails: boolean,
) {
  const today = await workspaceToday(reader.workspaceId);
  const after = query.cursor ? decodeCursor(query.cursor) : null;
  const rows = await selectPeople(db, today)
    .where(
      and(
        await peopleFilter(reader, query, seesEmails, today),
        after
          ? sql`(lower(${userTable.name}), ${userTable.id}) > (lower(${after[0]}), ${after[1]})`
          : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${userTable.name})`), asc(userTable.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    people: page.map((row) => shape(row, reader, seesEmails)),
    nextCursor:
      rows.length > query.limit && last ? encodeCursor(last.open) : null,
    /** Whether the reader has people of their own to filter by. */
    hasTeam: reader.team.size > 0,
  };
}

/** Every matching person with the columns only `people:update` may export. */
export async function exportRows(
  reader: PeopleReader,
  query: Omit<PeopleListQuery, "cursor" | "limit">,
  seesEmails: boolean,
) {
  const today = await workspaceToday(reader.workspaceId);
  return selectPeople(db, today)
    .where(await peopleFilter(reader, query, seesEmails, today))
    .orderBy(asc(sql`lower(${userTable.name})`), asc(userTable.id));
}

/**
 * The person as the reader may see them. `sees` tells an empty field from
 * one the reader may not see.
 */
export async function personDetail(
  reader: PeopleReader,
  userId: string,
  seesEmails: boolean,
) {
  const { workspaceId } = reader;
  const today = await workspaceToday(workspaceId);
  const [row] = await selectPeople(db, today)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
        isPersonSql,
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: PERSON_NOT_FOUND });
  const { guarded } = row;
  const [definitions, reports] = await Promise.all([
    listMemberFields(db, workspaceId),
    directReports(workspaceId, userId),
  ]);
  const employment = seesEmployment(reader, userId);
  const isSelf = userId === reader.userId;
  return {
    ...shape(row, reader, seesEmails),
    employeeNumber: (employment && guarded?.employeeNumber) || null,
    startedOn: (employment && guarded?.startedOn) || null,
    weeklyHours: (employment && guarded?.weeklyHours) || null,
    privateNotes: (reader.manages && guarded?.privateNotes) || null,
    sees: { employment, privateNotes: reader.manages },
    can: {
      edit: reader.manages,
      editOwn: isSelf,
      planAbsence: employment,
    },
    fields: definitions
      .filter((field) => seesField(reader, userId, field))
      .map((field) => ({
        id: field.id,
        label: field.label,
        type: field.type,
        options: field.options,
        isPrivate: field.isPrivate,
        value: guarded?.fields?.[field.id] ?? null,
        editable: reader.manages || (isSelf && field.selfEditable),
      })),
    reports,
  };
}

async function directReports(workspaceId: string, managerId: string) {
  return db
    .select({
      id: userTable.id,
      name: userTable.name,
      image: userTable.image,
      title: memberProfileTable.title,
    })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .innerJoin(memberProfileTable, profileJoin)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(memberProfileTable.managerId, managerId),
        isPersonSql,
      ),
    )
    .orderBy(asc(userTable.name), asc(userTable.id));
}

export type ProfilePatch = {
  title?: string | null;
  phone?: string | null;
  employeeNumber?: string | null;
  departmentId?: string | null;
  managerId?: string | null;
  siteId?: string | null;
  shiftId?: string | null;
  workCenterId?: string | null;
  weeklyHours?: string | null;
  startedOn?: string | null;
  privateNotes?: string | null;
  fields?: Record<string, FieldValue | null>;
};

/** What a person may change in their own profile, besides open fields. */
const OWN_KEYS = new Set<keyof ProfilePatch>(["phone", "fields"]);

type Values = Partial<typeof memberProfileTable.$inferInsert>;

async function assertWorkCenter(
  tx: Transaction,
  workspaceId: string,
  workCenterId: string,
) {
  const [center] = await tx
    .select({ id: workCenterTable.id })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.id, workCenterId),
        eq(workCenterTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!center) throw new HTTPException(404, { message: WORK_CENTER_NOT_FOUND });
}

/** The manager is a person here, and not one of this person's own people. */
async function assertManager(
  tx: Transaction,
  workspaceId: string,
  userId: string,
  managerId: string,
) {
  const boss = await assertPerson(tx, workspaceId, managerId);
  if (managerId === userId) {
    throw new HTTPException(422, { message: "Nobody is their own manager" });
  }
  if ((await managedUserIds(tx, workspaceId, userId)).includes(managerId)) {
    throw new HTTPException(422, {
      message: `${boss.name} already works for this person, so they can't be the manager as well`,
    });
  }
}

/** Checks the values given and turns them into columns. */
async function profileValues(
  tx: Transaction,
  workspaceId: string,
  userId: string,
  patch: ProfilePatch,
  current: Record<string, FieldValue>,
  definitions: readonly MemberField[],
  managersChecked: boolean,
): Promise<Values> {
  const values: Values = {};
  if (patch.title !== undefined) {
    values.title = cleanLine(patch.title, "title", MAX_NAME);
  }
  if (patch.phone !== undefined) {
    values.phone = cleanLine(patch.phone, "phone", 60);
  }
  if (patch.employeeNumber !== undefined) {
    values.employeeNumber = cleanLine(
      patch.employeeNumber,
      "employeeNumber",
      60,
    );
  }
  if (patch.privateNotes !== undefined) {
    values.privateNotes = cleanNotes(
      patch.privateNotes,
      "privateNotes",
      MAX_PRIVATE_NOTES,
    );
  }
  if (patch.weeklyHours !== undefined) values.weeklyHours = patch.weeklyHours;
  if (patch.startedOn !== undefined) values.startedOn = patch.startedOn;
  if (patch.departmentId !== undefined) {
    if (patch.departmentId) {
      await assertDepartment(tx, workspaceId, patch.departmentId);
    }
    values.departmentId = patch.departmentId;
  }
  if (patch.siteId !== undefined) {
    if (patch.siteId) await assertSite(tx, workspaceId, patch.siteId);
    values.siteId = patch.siteId;
  }
  if (patch.shiftId !== undefined) {
    if (patch.shiftId) await assertShift(tx, workspaceId, patch.shiftId);
    values.shiftId = patch.shiftId;
  }
  if (patch.workCenterId !== undefined) {
    if (patch.workCenterId) {
      await assertWorkCenter(tx, workspaceId, patch.workCenterId);
    }
    values.workCenterId = patch.workCenterId;
  }
  if (patch.managerId !== undefined) {
    if (patch.managerId && !managersChecked) {
      await assertManager(tx, workspaceId, userId, patch.managerId);
    }
    values.managerId = patch.managerId;
  }
  if (patch.fields !== undefined) {
    const fields = { ...current };
    for (const [id, raw] of Object.entries(patch.fields)) {
      const field = definitions.find((definition) => definition.id === id);
      if (!field) return bad("fields: a field that doesn't exist");
      const value = cleanFieldValue(field, raw);
      if (value === null) delete fields[id];
      else fields[id] = value;
    }
    values.fields = fields;
  }
  return values;
}

/** What everyone may see goes into the history in words; the rest doesn't. */
async function publicWords(
  tx: Transaction,
  workspaceId: string,
  userId: string,
): Promise<Record<string, unknown>> {
  const [row] = await selectPeople(tx, "1970-01-01")
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  return {
    title: row?.open.title ?? null,
    phone: row?.open.phone ?? null,
    department: row?.open.departmentName ?? null,
    manager: row?.open.managerName ?? null,
    site: row?.open.siteName ?? null,
    shift: row?.open.shiftName ?? null,
    workCenter: row?.open.workCenterName ?? null,
  };
}

const sameValue = (key: string, before: unknown, after: unknown) => {
  if (key === "weeklyHours") {
    return before === null || after === null
      ? before === after
      : Number(before) === Number(after);
  }
  return key === "fields"
    ? JSON.stringify(before ?? {}) === JSON.stringify(after ?? {})
    : before === after;
};

/** Writes one profile with its history; whether anything changed. */
export async function writeProfile(
  tx: Transaction,
  input: {
    workspaceId: string;
    actorId: string;
    userId: string;
    patch: ProfilePatch;
    definitions: readonly MemberField[];
    /** The caller checked all managers of a file together. */
    managersChecked?: boolean;
  },
): Promise<boolean> {
  const { workspaceId, actorId, userId, patch, definitions } = input;
  const [current] = await tx
    .select()
    .from(memberProfileTable)
    .where(
      and(
        eq(memberProfileTable.workspaceId, workspaceId),
        eq(memberProfileTable.userId, userId),
      ),
    )
    .limit(1)
    .for("update");
  const values = await profileValues(
    tx,
    workspaceId,
    userId,
    patch,
    current?.fields ?? {},
    definitions,
    input.managersChecked ?? false,
  );
  const changed = (Object.keys(values) as (keyof Values)[]).some(
    (key) =>
      !sameValue(
        key,
        (current as Values | undefined)?.[key] ?? null,
        values[key] ?? null,
      ),
  );
  if (!changed) return false;
  const before = await publicWords(tx, workspaceId, userId);
  await tx
    .insert(memberProfileTable)
    .values({ ...values, workspaceId, userId, updatedBy: actorId })
    .onConflictDoUpdate({
      target: [memberProfileTable.workspaceId, memberProfileTable.userId],
      set: { ...values, updatedBy: actorId, updatedAt: new Date() },
    });
  await recordEvent(tx, {
    workspaceId,
    recordType: PERSON_RECORD_TYPE,
    recordId: userId,
    action: "updated",
    actorId,
    changes: diffFields(before, await publicWords(tx, workspaceId, userId)),
  });
  return true;
}

export const NUMBER_TAKEN = "Another person already has this employee number";

export function rethrowTaken(error: unknown): never {
  if (isUniqueViolation(error, "member_profile_employee_number_unique")) {
    throw new HTTPException(409, { message: NUMBER_TAKEN });
  }
  throw error;
}

export async function updateProfile(
  reader: PeopleReader,
  userId: string,
  patch: ProfilePatch,
): Promise<void> {
  const { workspaceId } = reader;
  const definitions = await listMemberFields(db, workspaceId);
  if (!reader.manages) {
    if (userId !== reader.userId) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    const beyond = (Object.keys(patch) as (keyof ProfilePatch)[]).filter(
      (key) => !OWN_KEYS.has(key),
    );
    const closed = Object.keys(patch.fields ?? {}).filter(
      (id) => !definitions.find((field) => field.id === id)?.selfEditable,
    );
    if (beyond.length > 0 || closed.length > 0) {
      throw new HTTPException(403, {
        message:
          "You can change only your phone number and the fields open to you",
      });
    }
  }
  const person = await assertPerson(db, workspaceId, userId);
  const changed = await db
    .transaction(async (tx) => {
      if (patch.managerId !== undefined) await lockTree(tx, workspaceId);
      return writeProfile(tx, {
        workspaceId,
        actorId: reader.userId,
        userId,
        patch,
        definitions,
      });
    })
    .catch(rethrowTaken);
  if (!changed) return;
  await publishPeopleChange({
    workspaceId,
    recordType: "people",
    recordId: userId,
  });
  await publishEvent(PEOPLE_RECORD_EVENTS.personUpdated, {
    workspaceId,
    userId: reader.userId,
    personId: userId,
    name: person.name,
  });
}
