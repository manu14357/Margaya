import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {}, schema: {} }));

const { addMissingAction, BACKFILLED_ACTIONS } = await import(
  "../../../apps/api/src/migrations/role-action-backfill"
);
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
