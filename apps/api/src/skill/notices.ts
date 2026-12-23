import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import db from "../database";
import {
  memberSkillTable,
  skillTable,
  userTable,
  workspaceAppTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { hourIn } from "../lot/expiry-notices";
import { addDays } from "../lot/rules";
import { notifySystem } from "../notification/system";
import { isPersonSql } from "../people/members";
import { workProfiles } from "../people/service";
import { loadPeopleSettings } from "../people/settings";
import { PEOPLE_APP_KEY, PEOPLE_EVENTS } from "../people/types";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { memberIdsWith } from "../utils/member-ids-with";
import { getWorkspaceTimezone, todayInTimezone } from "../utils/timezone";

// Skills that run out soon. The job looks every hour, on one instance at a
// time, and tells in the workspace's morning: the person about their own,
// their manager about their people's in one notice, and whoever keeps the
// skills about people without a manager. Each last day is told about once;
// a renewal makes it new again.

export const SKILL_NOTICE_LEASE = "people-skill-notices";
export const SKILL_NOTICE_TYPE = "skills_expiring";
const LEASE_MS = 10 * 60 * 1000;
const FROM_HOUR = 6;
const AT_ONCE = 500;

/** Ids, names and the day everyone who reads skills may see. */
export type SkillExpiringEvent = {
  workspaceId: string;
  memberSkillId: string;
  skillId: string;
  skillName: string;
  personId: string;
  personName: string;
  expiresOn: string;
};

export type SkillNoticeOutcome = {
  degraded: boolean;
  skills: number;
  notified: number;
};

async function claim(workspaceId: string, today: string) {
  const { skillNoticeDays } = await loadPeopleSettings(db, workspaceId);
  const due = db
    .select({ id: memberSkillTable.id })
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
    .where(
      and(
        eq(memberSkillTable.workspaceId, workspaceId),
        eq(skillTable.active, true),
        isPersonSql,
        isNull(memberSkillTable.noticeOn),
        sql`${memberSkillTable.expiresOn} >= ${today}`,
        sql`${memberSkillTable.expiresOn} <= ${addDays(today, skillNoticeDays)}`,
      ),
    )
    .orderBy(memberSkillTable.expiresOn, memberSkillTable.id)
    .limit(AT_ONCE);
  const claimed = await db
    .update(memberSkillTable)
    .set({ noticeOn: today })
    .where(
      and(inArray(memberSkillTable.id, due), isNull(memberSkillTable.noticeOn)),
    )
    .returning({ id: memberSkillTable.id });
  if (claimed.length === 0) return [];
  const rows = await db
    .select({
      memberSkillId: memberSkillTable.id,
      skillId: skillTable.id,
      skillName: skillTable.name,
      personId: userTable.id,
      personName: userTable.name,
      expiresOn: memberSkillTable.expiresOn,
    })
    .from(memberSkillTable)
    .innerJoin(skillTable, eq(skillTable.id, memberSkillTable.skillId))
    .innerJoin(userTable, eq(userTable.id, memberSkillTable.userId))
    .where(
      inArray(
        memberSkillTable.id,
        claimed.map((row) => row.id),
      ),
    )
    .orderBy(memberSkillTable.expiresOn, userTable.name);
  return rows.map((row) => ({ ...row, expiresOn: row.expiresOn ?? "" }));
}

type Due = Awaited<ReturnType<typeof claim>>[number];

async function tell(workspaceId: string, userId: string, about: Due[]) {
  const [first] = about;
  if (!first) return;
  const own = about.every((one) => one.personId === userId);
  const one = about.length === 1;
  const whose = own ? "Your skill" : `${first.personName}'s skill`;
  await notifySystem({
    userId,
    type: SKILL_NOTICE_TYPE,
    // English fallbacks for email and digests; the web renders the type.
    title: one
      ? `${whose} "${first.skillName}" runs out soon`
      : `${about.length} skills run out soon`,
    content: one
      ? `Its last day is ${first.expiresOn}.`
      : `The first is "${first.skillName}" of ${first.personName}. Its last day is ${first.expiresOn}.`,
    eventData: {
      workspaceId,
      skillId: first.skillId,
      skillName: first.skillName,
      personId: first.personId,
      personName: first.personName,
      expiresOn: first.expiresOn,
      count: about.length,
      own,
    },
    resourceId: workspaceId,
    resourceType: "workspace",
    actorId: null,
  });
}

async function tellWorkspace(workspaceId: string, now: Date) {
  const timezone = await getWorkspaceTimezone(workspaceId);
  if (hourIn(timezone, now) < FROM_HOUR) return { skills: 0, notified: 0 };
  const due = await claim(workspaceId, todayInTimezone(timezone, now));
  if (due.length === 0) return { skills: 0, notified: 0 };
  const profiles = await workProfiles(db, workspaceId, [
    ...new Set(due.map((one) => one.personId)),
  ]);
  const letters = new Map<string, Due[]>();
  const add = (userId: string, one: Due) =>
    letters.set(userId, [...(letters.get(userId) ?? []), one]);
  let keepers: string[] | null = null;
  for (const one of due) {
    const event: SkillExpiringEvent = { workspaceId, ...one };
    await publishEvent(PEOPLE_EVENTS.skillExpiring, event);
    add(one.personId, one);
    const manager = profiles.get(one.personId)?.managerId;
    if (manager) {
      add(manager, one);
      continue;
    }
    keepers ??= await memberIdsWith(workspaceId, { skill: ["update"] });
    for (const keeper of keepers) {
      if (keeper !== one.personId) add(keeper, one);
    }
  }
  for (const [userId, about] of letters) await tell(workspaceId, userId, about);
  return { skills: due.length, notified: letters.size };
}

export async function tellAboutExpiringSkills(
  now: Date,
): Promise<SkillNoticeOutcome> {
  const outcome = { degraded: false, skills: 0, notified: 0 };
  const workspaces = await db
    .select({ id: workspaceAppTable.workspaceId })
    .from(workspaceAppTable)
    .where(
      and(
        eq(workspaceAppTable.appKey, PEOPLE_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    );
  for (const { id } of workspaces) {
    try {
      const told = await tellWorkspace(id, now);
      outcome.skills += told.skills;
      outcome.notified += told.notified;
    } catch (error) {
      outcome.degraded = true;
      console.error("people: failed to tell about skills that run out", error);
    }
  }
  return outcome;
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runSkillNotices(now: Date = new Date()) {
  return withJobLease(
    SKILL_NOTICE_LEASE,
    () => tellAboutExpiringSkills(now),
    () => ({ degraded: false, skills: 0, notified: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
