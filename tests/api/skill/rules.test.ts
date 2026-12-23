import { describe, expect, it, vi } from "vitest";

// Who may do which work, without a database: the gate's pure check, how a
// skill's state is read, how long it has been held, managers without loops,
// shifts across midnight and who sees which personal detail.
vi.mock("../../../apps/api/src/database", () => ({ default: {}, schema: {} }));

import {
  seesEmployment,
  seesField,
  seesSkillProof,
} from "../../../apps/api/src/people/access";
import { managerLoop } from "../../../apps/api/src/people/csv";
import { shiftMinutes } from "../../../apps/api/src/people/shifts";
import { heldSinceAfter } from "../../../apps/api/src/skill/holders";
import {
  type HeldSkill,
  missingSkills,
  type SkillNeed,
  type SkillRules,
  skillNeeds,
} from "../../../apps/api/src/skill/rules";
import { skillState } from "../../../apps/api/src/skill/skills";

const need = (more: Partial<SkillNeed> = {}): SkillNeed => ({
  skillIds: ["weld"],
  minLevel: 2,
  policy: "block",
  from: "work_center",
  fromName: "Welding",
  ...more,
});

function rules(
  held: Record<string, Record<string, HeldSkill>> = {},
  more: Partial<SkillRules> = {},
): SkillRules {
  return {
    skillNames: new Map([
      ["weld", "Welding"],
      ["tig", "TIG welding"],
      ["fork", "Forklift"],
    ]),
    byProcess: new Map(),
    byWorkCenter: new Map([["wc1", [need()]]]),
    byItem: new Map(),
    held: new Map(
      Object.entries(held).map(([userId, skills]) => [
        userId,
        new Map(Object.entries(skills)),
      ]),
    ),
    ...more,
  };
}

const ABLE: HeldSkill = {
  level: 2,
  heldSince: "2026-01-01",
  expiresOn: "2026-12-31",
};

describe("skillNeeds", () => {
  it("asks for nothing when the work names nothing known", () => {
    expect(skillNeeds(rules(), {})).toEqual([]);
    expect(skillNeeds(rules(), { workCenterId: "other" })).toEqual([]);
  });

  it("adds the process, the work center, the item and the operation", () => {
    const process = need({ from: "process", skillIds: ["tig"] });
    const item = need({ from: "item", skillIds: ["fork"], minLevel: 3 });
    const all = skillNeeds(
      rules(
        {},
        {
          byProcess: new Map([["p1", process]]),
          byItem: new Map([["i1", [item]]]),
        },
      ),
      { processId: "p1", workCenterId: "wc1", itemId: "i1", skillId: "fork" },
    );
    expect(all.map(({ from }) => from)).toEqual([
      "process",
      "work_center",
      "item",
      "operation",
    ]);
    expect(all[3]).toMatchObject({ skillIds: ["fork"], policy: "block" });
  });

  it("forgets an operation's skill that was turned off or deleted", () => {
    expect(skillNeeds(rules(), { skillId: "gone" })).toEqual([]);
  });
});

describe("missingSkills", () => {
  const work = { workCenterId: "wc1" };

  it("lets a person with a valid skill at the level through", () => {
    expect(
      missingSkills(rules({ u1: { weld: ABLE } }), "u1", work, "2026-06-01"),
    ).toEqual([]);
  });

  it("says missing, expired or level", () => {
    expect(missingSkills(rules(), "u1", work, "2026-06-01")[0]?.why).toBe(
      "missing",
    );
    const expired = missingSkills(
      rules({ u1: { weld: ABLE } }),
      "u1",
      work,
      "2027-01-01",
    )[0];
    expect(expired).toMatchObject({ why: "expired", expiredOn: "2026-12-31" });
    expect(
      missingSkills(
        rules({ u1: { weld: { ...ABLE, level: 1 } } }),
        "u1",
        work,
        "2026-06-01",
      )[0]?.why,
    ).toBe("level");
  });

  it("counts the last valid day and never a day before it was held", () => {
    const held = rules({ u1: { weld: ABLE } });
    expect(missingSkills(held, "u1", work, "2026-12-31")).toEqual([]);
    expect(missingSkills(held, "u1", work, "2025-12-31")[0]?.why).toBe(
      "missing",
    );
  });

  it("judges offline work on the day it was done", () => {
    const held = rules({ u1: { weld: ABLE } });
    // Done before it ran out, sent afterwards: still allowed.
    expect(missingSkills(held, "u1", work, "2026-12-30")).toEqual([]);
  });

  it("is satisfied by any one skill of a need", () => {
    const either = rules(
      { u1: { tig: { ...ABLE, expiresOn: null } } },
      {
        byWorkCenter: new Map([["wc1", [need({ skillIds: ["weld", "tig"] })]]]),
      },
    );
    expect(missingSkills(either, "u1", work, "2030-01-01")).toEqual([]);
  });

  it("asks for a skill a process wants but nobody set up", () => {
    const process = need({ from: "process", skillIds: [], processId: "p1" });
    const result = missingSkills(
      rules({}, { byProcess: new Map([["p1", process]]) }),
      "u1",
      { processId: "p1" },
      "2026-06-01",
    );
    expect(result).toEqual([
      { need: process, why: "not_set_up", expiredOn: null },
    ]);
  });

  it("needs every need, not just one", () => {
    const two = rules(
      { u1: { weld: ABLE } },
      {
        byItem: new Map([["i1", [need({ from: "item", skillIds: ["fork"] })]]]),
      },
    );
    const result = missingSkills(
      two,
      "u1",
      { workCenterId: "wc1", itemId: "i1" },
      "2026-06-01",
    );
    expect(result.map(({ need: { from } }) => from)).toEqual(["item"]);
  });
});

describe("skillState", () => {
  const window = { today: "2026-06-01", soon: "2026-07-01" };
  it("reads valid, expiring and expired", () => {
    expect(skillState(null, window)).toBe("valid");
    expect(skillState("2026-07-02", window)).toBe("valid");
    expect(skillState("2026-07-01", window)).toBe("expiring");
    expect(skillState("2026-06-01", window)).toBe("expiring");
    expect(skillState("2026-05-31", window)).toBe("expired");
  });
});

describe("heldSinceAfter", () => {
  const before = {
    heldSince: "2025-01-01",
    trainedOn: "2026-01-01",
    expiresOn: "2026-12-31",
  };
  it("starts on the training day the first time", () => {
    expect(heldSinceAfter(null, "2026-03-01")).toBe("2026-03-01");
  });
  it("keeps the first day across a renewal in time", () => {
    expect(heldSinceAfter(before, "2026-12-01")).toBe("2025-01-01");
    expect(heldSinceAfter(before, "2027-01-01")).toBe("2025-01-01");
  });
  it("starts again after a gap", () => {
    expect(heldSinceAfter(before, "2027-01-02")).toBe("2027-01-02");
  });
  it("moves back to an earlier corrected day", () => {
    expect(heldSinceAfter(before, "2024-06-01")).toBe("2024-06-01");
  });
  it("never ends a skill that lasts for good", () => {
    expect(heldSinceAfter({ ...before, expiresOn: null }, "2030-01-01")).toBe(
      "2025-01-01",
    );
  });
});

describe("managerLoop", () => {
  it("finds a person who would end up above themselves", () => {
    const managers = new Map<string, string | null>([
      ["a", "b"],
      ["b", "c"],
      ["c", "a"],
    ]);
    expect(managerLoop(managers, ["a"])).toBe("a");
    expect(managerLoop(new Map([["a", "a"]]), ["a"])).toBe("a");
  });
  it("lets a chain without a loop pass, also above an old loop", () => {
    const managers = new Map<string, string | null>([
      ["a", "b"],
      ["b", "c"],
      ["c", null],
      ["x", "y"],
      ["y", "x"],
    ]);
    expect(managerLoop(managers, ["a", "b"])).toBeNull();
    // A loop among others is not the changed person's.
    expect(managerLoop(new Map([["d", "x"], ...managers]), ["d"])).toBeNull();
  });
});

describe("shiftMinutes", () => {
  it("counts a day shift and one across midnight", () => {
    expect(shiftMinutes({ startTime: "06:00", endTime: "14:00" })).toBe(480);
    expect(shiftMinutes({ startTime: "22:00", endTime: "06:00" })).toBe(480);
    expect(shiftMinutes({ startTime: "08:00", endTime: "08:00" })).toBe(1440);
  });
});

describe("who sees what", () => {
  const plain = { userId: "me", team: new Set<string>(), manages: false };
  const lead = { userId: "lead", team: new Set(["me"]), manages: false };
  const admin = { userId: "admin", team: new Set<string>(), manages: true };

  it("shows employment and the reason of an absence to self, manager and people:update", () => {
    expect(seesEmployment(plain, "me")).toBe(true);
    expect(seesEmployment(lead, "me")).toBe(true);
    expect(seesEmployment(admin, "me")).toBe(true);
    expect(seesEmployment(plain, "other")).toBe(false);
    expect(seesEmployment(lead, "other")).toBe(false);
  });

  it("shows a skill's note and certificate to self, manager and skill:update", () => {
    expect(seesSkillProof({ ...plain, managesSkills: false }, "me")).toBe(true);
    expect(seesSkillProof({ ...lead, managesSkills: false }, "me")).toBe(true);
    expect(seesSkillProof({ ...plain, managesSkills: true }, "x")).toBe(true);
    expect(seesSkillProof({ ...plain, managesSkills: false }, "x")).toBe(false);
  });

  it("shows a private field only to people:update, and to the person when they fill it in", () => {
    const open = { isPrivate: false, selfEditable: false };
    const closed = { isPrivate: true, selfEditable: false };
    const own = { isPrivate: true, selfEditable: true };
    expect(seesField(plain, "other", open)).toBe(true);
    expect(seesField(plain, "me", closed)).toBe(false);
    expect(seesField(lead, "me", closed)).toBe(false);
    expect(seesField(admin, "me", closed)).toBe(true);
    expect(seesField(plain, "me", own)).toBe(true);
    expect(seesField(plain, "other", own)).toBe(false);
  });
});
