import { describe, expect, it } from "vitest";
import {
  AI_FEATURE_APPS,
  aiApps,
  aiOnForApp,
  appOfAiCall,
  assertPolicyAllowsApp,
} from "../../../apps/api/src/ai/apps";
import { AI_FEATURES } from "../../../apps/api/src/ai/features";

describe("AI per app", () => {
  it("knows the app of every feature that has one", () => {
    const assists = AI_FEATURES.filter((feature) =>
      /_assist$/.test(feature),
    ).filter(
      (feature) => !["editor_assist", "import_assist"].includes(feature),
    );
    expect(assists.filter((feature) => !AI_FEATURE_APPS[feature])).toEqual([]);
  });

  it("lets a call name its app and falls back to the feature's", () => {
    expect(appOfAiCall("document_extract", "purchasing")).toBe("purchasing");
    expect(appOfAiCall("people_assist")).toBe("people");
    expect(appOfAiCall("summarize")).toBeNull();
  });

  it("refuses only the apps that are switched off", () => {
    const policy = { disabledApps: ["people" as const] };
    expect(aiOnForApp(policy, null)).toBe(true);
    expect(aiApps(policy)).not.toContain("people");
    expect(() => assertPolicyAllowsApp(policy, "sales")).not.toThrow();
    expect(() => assertPolicyAllowsApp(policy, "people")).toThrow(
      /turned off for this app/,
    );
  });
});
