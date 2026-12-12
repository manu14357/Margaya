import { describe, expect, it } from "vitest";
import {
  APP_DEFINITIONS,
  APP_GROUP_OF,
  APP_KEYS,
  appsForKind,
  isWorkspaceKind,
  MANUFACTURING_APP_KEYS,
  missingRequirements,
  planKindSwitch,
  showsManufacturing,
  WORKSPACE_KINDS,
  workspaceKindOf,
} from "./index";

describe("workspace kinds", () => {
  it("knows the three kinds and reads anything else as both", () => {
    expect(WORKSPACE_KINDS).toEqual(["projects", "manufacturing", "both"]);
    expect(isWorkspaceKind("projects")).toBe(true);
    expect(isWorkspaceKind("factory")).toBe(false);
    expect(isWorkspaceKind(undefined)).toBe(false);
    expect(workspaceKindOf(null)).toBe("both");
    expect(workspaceKindOf("manufacturing")).toBe("manufacturing");
  });

  it("shows manufacturing everywhere but in a projects workspace", () => {
    expect(showsManufacturing("projects")).toBe(false);
    expect(showsManufacturing("manufacturing")).toBe(true);
    expect(showsManufacturing("both")).toBe(true);
    expect(showsManufacturing(undefined)).toBe(true);
  });

  it("groups every app, and lists every non-work app as manufacturing", () => {
    for (const key of APP_KEYS) expect(APP_GROUP_OF[key]).toBeDefined();
    expect([...MANUFACTURING_APP_KEYS]).toEqual(
      APP_KEYS.filter((key) => APP_GROUP_OF[key] !== "work"),
    );
  });

  it("starts projects with no apps and the others with every shipped app", () => {
    expect(appsForKind("projects")).toEqual([]);
    const plant = appsForKind("manufacturing");
    expect(plant).toEqual(
      APP_KEYS.filter((key) => APP_DEFINITIONS[key].available),
    );
    expect(appsForKind("both")).toEqual(plant);
  });

  it("orders the starting apps so each one's requirements come first", () => {
    const on: string[] = [];
    for (const key of appsForKind("manufacturing")) {
      expect(missingRequirements(key, on as never)).toEqual([]);
      on.push(key);
    }
  });

  it("switches plant apps off, dependents first, when going to projects", () => {
    const plan = planKindSwitch("both", "projects", [
      "costing",
      "items",
      "inventory",
      "lots",
    ]);
    expect(plan.turnOn).toEqual([]);
    // Costing prices project time too, so it stays.
    expect(plan.turnOff).toEqual(["lots", "inventory", "items"]);
  });

  it("switches the type's apps on when leaving projects", () => {
    const plan = planKindSwitch("projects", "manufacturing", ["costing"]);
    expect(plan.turnOff).toEqual([]);
    expect(plan.turnOn).not.toContain("costing");
    expect(plan.turnOn).toContain("production");
  });

  it("keeps the apps between manufacturing and both, and on no change", () => {
    expect(planKindSwitch("both", "manufacturing", [])).toEqual({
      turnOn: [],
      turnOff: [],
    });
    expect(planKindSwitch("manufacturing", "both", ["items"])).toEqual({
      turnOn: [],
      turnOff: [],
    });
    expect(planKindSwitch("projects", "projects", [])).toEqual({
      turnOn: [],
      turnOff: [],
    });
  });
});
