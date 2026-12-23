import { describe, expect, it } from "vitest";
import { featurePageList } from "@/lib/features";
import { featureExtra, featureScene } from "./feature-scenes";

describe("feature page scenes", () => {
  // The home page is short: these demos live only here.
  it.each([
    ["plan", "modules"],
    ["plan", "estimates"],
    ["plan", "intake"],
    ["plan", "publicBoards"],
    ["views", "home"],
    ["views", "yourWork"],
    ["views", "digest"],
    ["views", "keyboard"],
    ["docs", "together"],
    ["automate", "integrations"],
    ["automate", "api"],
    ["automate", "mcp"],
    ["automate", "jira"],
    ["manufacturing", "plan"],
    ["manufacturing", "trace"],
    ["selfHost", "safety"],
  ] as const)("%s shows its %s demo", (page, section) => {
    const entry = featurePageList.find((one) => one.copyKey === page);
    expect(Object.keys(entry?.copy.sections ?? {})).toContain(section);
    expect(featureScene(page, section)).toBeTypeOf("function");
  });

  it("lists the keys under the intake and command bar demos", () => {
    expect(featureExtra("plan", "intake")).toBeTypeOf("function");
    expect(featureExtra("views", "keyboard")).toBeTypeOf("function");
  });
});
