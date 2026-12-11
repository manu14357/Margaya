import enUS from "@i18n/en-US.json";
import { APP_DEFINITIONS, APP_KEYS, STANDARD_UNITS } from "@margaya/apps";
import { describe, expect, it } from "vitest";
import { appSwitchRefusal } from "./workspace-app-errors";
import {
  APP_DESCRIPTION_KEYS,
  APP_ICONS,
  APP_NAME_KEYS,
  APP_PREVIEW_KEYS,
  activeUnitSystem,
  isAppDisabledError,
  navigableApps,
  STANDARD_UNIT_NAME_KEYS,
  unitDisplayName,
} from "./workspace-apps";

function lookup(key: string): unknown {
  const [namespace, path] = key.split(":");
  let node: unknown = (enUS as Record<string, unknown>)[namespace as string];
  for (const part of (path ?? "").split(".")) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  return node;
}

describe("app registry on the web", () => {
  it("writes out the same i18n keys as the registry, all in en-US", () => {
    for (const key of APP_KEYS) {
      expect(APP_NAME_KEYS[key]).toBe(APP_DEFINITIONS[key].nameKey);
      expect(APP_DESCRIPTION_KEYS[key]).toBe(
        APP_DEFINITIONS[key].descriptionKey,
      );
      expect(typeof lookup(APP_NAME_KEYS[key])).toBe("string");
      expect(typeof lookup(APP_DESCRIPTION_KEYS[key])).toBe("string");
      expect(APP_ICONS[key]).toBeTruthy();
      for (const preview of APP_PREVIEW_KEYS[key] ?? []) {
        expect(typeof lookup(preview), preview).toBe("string");
      }
    }
  });

  it("names every standard unit, with the registry's own keys", () => {
    for (const unit of STANDARD_UNITS) {
      expect(STANDARD_UNIT_NAME_KEYS[unit.code]).toBe(unit.nameKey);
      expect(lookup(unit.nameKey)).toBe(unit.name);
    }
  });
});

describe("navigableApps", () => {
  const all = {
    quality_issue: ["read"],
    maintenance: ["read"],
    cost: ["read"],
    item: ["read"],
  };

  it("lists switched-on, shipped apps in registry order", () => {
    expect(
      navigableApps(["costing", "quality", "items"], all).map((a) => a.key),
    ).toEqual(["quality", "costing", "items"]);
  });

  it("leaves out apps the person can't read", () => {
    expect(
      navigableApps(["quality", "maintenance"], { maintenance: ["read"] }).map(
        (a) => a.key,
      ),
    ).toEqual(["maintenance"]);
    expect(navigableApps(["quality"], undefined)).toEqual([]);
  });

  it("lists Inventory for people who only count or only move stock", () => {
    const keys = (statements: Record<string, string[]>) =>
      navigableApps(["items", "inventory", "purchasing"], statements).map(
        (app) => app.key,
      );
    expect(keys({ stock: ["count"] })).toEqual(["inventory"]);
    expect(keys({ stock: ["move"] })).toEqual(["inventory"]);
    expect(keys({ stock: ["adjust"] })).toEqual([]);
    expect(keys({ stock: [] })).toEqual([]);
  });
});

describe("errors", () => {
  it("recognises the off-app 403 and nothing else", () => {
    const body = JSON.stringify({ code: "APP_DISABLED", appKey: "quality" });
    expect(isAppDisabledError({ status: 403, message: body })).toBe(true);
    expect(isAppDisabledError({ status: 403, message: "Forbidden" })).toBe(
      false,
    );
    expect(isAppDisabledError({ status: 409, message: body })).toBe(false);
    expect(isAppDisabledError(null)).toBe(false);
  });

  it("reads a switch refusal and drops unknown app keys", () => {
    const message = JSON.stringify({
      code: "APP_REQUIRED_BY",
      message: "Turn off Inventory first",
      apps: ["inventory", "nope"],
    });
    expect(appSwitchRefusal({ status: 409, message })).toEqual({
      code: "APP_REQUIRED_BY",
      message: "Turn off Inventory first",
      apps: ["inventory"],
    });
    expect(appSwitchRefusal({ status: 409, message: "not json" })).toBeNull();
    expect(appSwitchRefusal({ status: 400, message })).toBeNull();
    expect(
      appSwitchRefusal({
        status: 409,
        message: JSON.stringify({ code: "OTHER" }),
      }),
    ).toBeNull();
  });
});

describe("units", () => {
  const t = (key: string) => `t(${key})`;

  it("translates a standard unit only while it keeps its English name", () => {
    expect(unitDisplayName({ name: "Kilogram", standardCode: "kg" }, t)).toBe(
      "t(apps:units.standard.kilogram)",
    );
    expect(unitDisplayName({ name: "Kilo", standardCode: "kg" }, t)).toBe(
      "Kilo",
    );
    expect(unitDisplayName({ name: "Pallet", standardCode: null }, t)).toBe(
      "Pallet",
    );
  });

  it("tells which measurement system is on", () => {
    const unit = (standardCode: string | null, active: boolean) => ({
      standardCode,
      active,
    });
    expect(
      activeUnitSystem([unit("kg", true), unit("lb", false), unit("EA", true)]),
    ).toBe("metric");
    expect(activeUnitSystem([unit("kg", false), unit("lb", true)])).toBe(
      "imperial",
    );
    expect(activeUnitSystem([unit("kg", true), unit("lb", true)])).toBe(
      "mixed",
    );
    expect(activeUnitSystem([unit(null, true), unit("EA", true)])).toBe(
      "mixed",
    );
  });
});
