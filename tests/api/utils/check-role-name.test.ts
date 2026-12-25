import { describe, expect, it } from "vitest";
import { roleNameProblem } from "../../../apps/api/src/utils/check-role-name";

describe("roleNameProblem", () => {
  it.each(["planner", "shift lead (night)", "ש", "x".repeat(64)])(
    "accepts %j",
    (name) => expect(roleNameProblem(name)).toBeNull(),
  );

  it.each([
    "",
    "  ",
    " planner",
    "planner,admin",
    "<b>",
    "a\nb",
    "x".repeat(65),
  ])("refuses %j", (name) =>
    expect(roleNameProblem(name)).toEqual(expect.any(String)),
  );
});
