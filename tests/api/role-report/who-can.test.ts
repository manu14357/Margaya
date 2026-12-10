import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { parsePermission, sortRoles, UNKNOWN_PERMISSION } = await import(
  "../../../apps/api/src/role-report/who-can"
);

describe("parsePermission", () => {
  it("splits a known permission", () => {
    expect(parsePermission("task:delete")).toEqual({
      resource: "task",
      action: "delete",
    });
  });

  it.each(["task", "task:fly", "nothing:read", "task:delete:extra", ":"])(
    "refuses %s",
    (value) => {
      expect(() => parsePermission(value)).toThrow(UNKNOWN_PERMISSION);
    },
  );
});

describe("sortRoles", () => {
  it("puts built-in roles first, from most to least, then custom by name", () => {
    expect(
      sortRoles([
        "planner",
        "viewer",
        "guest",
        "admin",
        "auditor",
        "owner",
        "member",
      ]),
    ).toEqual([
      "owner",
      "admin",
      "member",
      "viewer",
      "guest",
      "auditor",
      "planner",
    ]);
  });
});
