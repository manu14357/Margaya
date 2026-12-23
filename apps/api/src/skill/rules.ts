// Who may do which work, as data and one pure check. The floor loads the
// rules for one person; the schedule loads them once for everyone.

/** 1 in training, 2 works alone, 3 can train others. */
export const SKILL_LEVELS = [1, 2, 3] as const;
export const WORKS_ALONE = 2;

export type SkillPolicy = "block" | "warn";

export type SkillNeed = {
  /** Any one of these is enough. */
  skillIds: readonly string[];
  minLevel: number;
  policy: SkillPolicy;
  /** What asks for it: a process, a work center, an item or the operation. */
  from: "process" | "work_center" | "item" | "operation";
  /** The name of what asks, for messages; null for the operation itself. */
  fromName: string | null;
  /** The process that asks, when no skill is tied to it yet. */
  processId?: string;
};

export type HeldSkill = {
  level: number;
  /** YYYY-MM-DD. */
  heldSince: string;
  /** Valid through this day; null: for good. */
  expiresOn: string | null;
};

export type SkillRules = {
  skillNames: ReadonlyMap<string, string>;
  byProcess: ReadonlyMap<string, SkillNeed>;
  byWorkCenter: ReadonlyMap<string, readonly SkillNeed[]>;
  byItem: ReadonlyMap<string, readonly SkillNeed[]>;
  /** User id, then skill id. */
  held: ReadonlyMap<string, ReadonlyMap<string, HeldSkill>>;
};

/** What work it is; everything that isn't known asks for nothing. */
export type WorkToDo = {
  processId?: string | null;
  workCenterId?: string | null;
  itemId?: string | null;
  /** The operation's own skill. */
  skillId?: string | null;
};

export type MissingSkill = {
  need: SkillNeed;
  why: "missing" | "expired" | "level" | "not_set_up";
  /** Set when it ran out. */
  expiredOn: string | null;
};

/** Every skill this work asks for. All of them are needed. */
export function skillNeeds(rules: SkillRules, work: WorkToDo): SkillNeed[] {
  const process = work.processId ? rules.byProcess.get(work.processId) : null;
  const needs = [
    ...(process ? [process] : []),
    ...((work.workCenterId && rules.byWorkCenter.get(work.workCenterId)) || []),
    ...((work.itemId && rules.byItem.get(work.itemId)) || []),
  ];
  // A skill that was turned off asks for nothing.
  if (work.skillId && rules.skillNames.has(work.skillId)) {
    needs.push({
      skillIds: [work.skillId],
      minLevel: WORKS_ALONE,
      policy: "block",
      from: "operation",
      fromName: null,
    });
  }
  return needs;
}

/** What `userId` lacks on `onDate`; empty when they may do the work. */
export function missingSkills(
  rules: SkillRules,
  userId: string,
  work: WorkToDo,
  onDate: string,
): MissingSkill[] {
  const mine = rules.held.get(userId);
  return skillNeeds(rules, work).flatMap((need): MissingSkill[] => {
    if (need.skillIds.length === 0) {
      return [{ need, why: "not_set_up", expiredOn: null }];
    }
    let why: MissingSkill["why"] = "missing";
    let expiredOn: string | null = null;
    for (const skillId of need.skillIds) {
      const skill = mine?.get(skillId);
      if (!skill || skill.heldSince > onDate) continue;
      if (skill.expiresOn && skill.expiresOn < onDate) {
        if (why === "missing") {
          why = "expired";
          expiredOn = skill.expiresOn;
        }
        continue;
      }
      if (skill.level >= need.minLevel) return [];
      why = "level";
      expiredOn = null;
    }
    return [{ need, why, expiredOn }];
  });
}
