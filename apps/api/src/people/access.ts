import type { Context } from "hono";
import { currentRequestApiKey } from "../api-key/scope";
import db from "../database";
import { memberIdsWith } from "../utils/member-ids-with";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { managedUserIds } from "./service";

// Who sees what about a person. One place decides it; every route, export,
// history entry and event goes by this table.
//
//   Everyone with people:read (and the person)
//     name, picture, email (the workspace's own rule, member-emails.ts),
//     title, department, manager, site, shift, usual work center, work
//     phone, custom fields that are not private, days away (from, to and
//     hours, never why), skills with their level and dates (skill:read)
//   The person, their managers (however many levels up) and people:update
//     employee number, start date, weekly hours, the kind and the note of an
//     absence
//   The person, their managers and skill:update
//     the note and the certificate files of a skill they hold
//   people:update only, not even the person
//     private notes, private custom fields (a private field the person may
//     fill in themselves is shown to them as well)
//
// Events, realtime hints, webhooks, the audit log, notifications and MCP
// answers carry ids, names and dates of what everyone may see, and never a
// value from the last three groups.

export type PeopleReader = {
  workspaceId: string;
  userId: string;
  /** Holds people:update. */
  manages: boolean;
  /** Holds skill:update. */
  managesSkills: boolean;
  /** The people this reader is the manager of, directly or not. */
  team: ReadonlySet<string>;
};

export async function peopleReader(c: Context): Promise<PeopleReader> {
  const workspaceId = c.get("workspaceId") as string;
  const userId = c.get("userId") as string;
  const [manages, managesSkills, team] = await Promise.all([
    hasWorkspacePermission(c, { people: ["update"] }),
    hasWorkspacePermission(c, { skill: ["update"] }),
    managedUserIds(db, workspaceId, userId),
  ]);
  return { workspaceId, userId, manages, managesSkills, team: new Set(team) };
}

type Seer = Pick<PeopleReader, "userId" | "team">;

const isOwnOrTeam = (reader: Seer, personId: string) =>
  personId === reader.userId || reader.team.has(personId);

/** Employee number, start date, weekly hours; why somebody is away. */
export function seesEmployment(
  reader: Seer & Pick<PeopleReader, "manages">,
  personId: string,
): boolean {
  return reader.manages || isOwnOrTeam(reader, personId);
}

/** The note and the certificate of a skill. */
export function seesSkillProof(
  reader: Seer & Pick<PeopleReader, "managesSkills">,
  personId: string,
): boolean {
  return reader.managesSkills || isOwnOrTeam(reader, personId);
}

/** A custom field's value. */
export function seesField(
  reader: Pick<PeopleReader, "userId" | "manages">,
  personId: string,
  field: { isPrivate: boolean; selfEditable: boolean },
): boolean {
  return (
    !field.isPrivate ||
    reader.manages ||
    (field.selfEditable && personId === reader.userId)
  );
}

/** Whether the reader may write this person's days away. */
export const plansAbsence = seesEmployment;

/**
 * `seesSkillProof` where there is no request context at hand, only a user
 * id (files and history of a held skill). An API key counts with its own
 * scope, which may be narrower than the person's role.
 */
export async function skillProofReader(
  workspaceId: string,
  userId: string,
): Promise<Seer & Pick<PeopleReader, "managesSkills">> {
  const key = currentRequestApiKey();
  const inScope =
    !key?.permissions || key.permissions.skill?.includes("update") === true;
  const [team, managers] = await Promise.all([
    managedUserIds(db, workspaceId, userId),
    inScope ? memberIdsWith(workspaceId, { skill: ["update"] }) : [],
  ]);
  return {
    userId,
    team: new Set(team),
    managesSkills: managers.some((id) => id === userId),
  };
}
