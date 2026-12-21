import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {}, schema: {} }));

const {
  addDerivedRights,
  addMissingAction,
  BACKFILLED_ACTIONS,
  DERIVED_RIGHTS,
} = await import("../../../apps/api/src/migrations/role-action-backfill");
const { defaultRolePayloads } = await import(
  "../../../packages/permissions/src/index"
);

describe("role action backfill", () => {
  it("lists project:hold", () => {
    expect(BACKFILLED_ACTIONS).toContainEqual({
      resource: "project",
      action: "hold",
    });
  });

  it("adds hold to a stored admin row that lacks it", () => {
    const stored = { project: ["create", "read", "update", "delete", "share"] };
    expect(
      addMissingAction(stored, defaultRolePayloads.admin, "project", "hold"),
    ).toEqual({
      project: ["create", "read", "update", "delete", "share", "hold"],
    });
  });

  it("leaves member rows, rows that already have it and rows without the resource", () => {
    expect(
      addMissingAction(
        { project: ["read"] },
        defaultRolePayloads.member,
        "project",
        "hold",
      ),
    ).toBeNull();
    expect(
      addMissingAction(
        { project: ["hold"] },
        defaultRolePayloads.admin,
        "project",
        "hold",
      ),
    ).toBeNull();
    expect(
      addMissingAction({}, defaultRolePayloads.admin, "project", "hold"),
    ).toBeNull();
  });
});

describe("rights split off from older ones", () => {
  const add = (stored: Record<string, string[]>) =>
    addDerivedRights(stored, DERIVED_RIGHTS);

  it("gives budgets to who saw costs, and setting them to who edited the project", () => {
    expect(add({ cost: ["read"] })).toEqual({
      cost: ["read"],
      budget: ["read"],
    });
    expect(
      add({ cost: ["read"], project: ["update"], budget: ["update"] }),
    ).toEqual({
      cost: ["read"],
      project: ["update"],
      budget: ["update", "read"],
    });
    expect(add({ cost: ["read"], project: ["read", "update"] })).toEqual({
      cost: ["read"],
      project: ["read", "update"],
      budget: ["read", "update"],
    });
  });

  it("leaves everyone else as they were", () => {
    expect(add({ project: ["read", "update"] })).toBeNull();
    expect(add({ cost: ["update"], project: ["update"] })).toBeNull();
    expect(
      add({
        cost: ["read"],
        project: ["update"],
        budget: ["read", "update"],
      }),
    ).toBeNull();
  });
});
