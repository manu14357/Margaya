import { describe, expect, it } from "vitest";
import { helpPage } from "./help-page";

const WS = "/dashboard/workspace/w1";

describe("the page a question is about", () => {
  it("names the module and its open tab", () => {
    expect(helpPage(`${WS}/sales`, "quotes")).toBe("sales.quotes");
    expect(helpPage(`${WS}/sales`, null)).toBe("sales");
  });

  it("names a settings page by its own word", () => {
    expect(helpPage("/dashboard/settings/workspace/ai", null)).toBe(
      "settings.ai",
    );
    expect(helpPage("/dashboard/settings/workspace/audit-log/", null)).toBe(
      "settings.audit-log",
    );
    expect(helpPage("/dashboard/settings", null)).toBe("settings");
  });

  it("never carries an id", () => {
    expect(
      helpPage("/dashboard/settings/projects/cm3x9k2p0000/general", null),
    ).toBe("settings");
    expect(helpPage(`${WS}/project/p1/task/t1`, null)).toBe("task");
  });

  it("is unknown outside the app", () => {
    expect(helpPage("/auth/sign-in", null)).toBeUndefined();
  });
});
