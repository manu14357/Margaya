import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import en from "@i18n/en-US.json";
import { describe, expect, it, vi } from "vitest";
import { CONFIGURATOR_TABS } from "@/components/configurator/configurator-page";
import { COSTING_TABS } from "@/components/costing/costing-sections";
import { INVENTORY_TABS } from "@/components/inventory/inventory-sections";
import { ITEMS_TABS } from "@/components/items/item-sections";
import { LOTS_TABS } from "@/components/lots/lots-sections";
import { MAINTENANCE_TABS } from "@/components/maintenance/maintenance-sections";
import { PLANNING_TABS } from "@/components/material-planning/planning-sections";
import { PEOPLE_TABS } from "@/components/people/people-sections";
import { PRODUCTION_TABS } from "@/components/production/production-sections";
import { PURCHASING_TABS } from "@/components/purchasing/purchasing-sections";
import { QUALITY_TABS } from "@/components/quality/quality-sections";
import { SALES_TABS } from "@/components/sales/sales-sections";
import { SCHEDULING_TABS } from "@/components/scheduling/scheduling-sections";
import { SERVICE_TABS } from "@/components/service/service-sections";
import { TRAINING_TABS } from "@/components/training/training-ui";
import { hintScreen } from "./tip-pages";
import { ANCHOR_NAMES, TIP_SETS } from "./tip-sets";

// The build fills the version in; the tab lists' pages show it.
vi.mock("@/components/version-display", () => ({
  APP_VERSION: "1.0.0",
  CHANGELOG_URL: "https://example.com/changelog",
}));

const WS = "/dashboard/workspace/w1";
const PROJECT = `${WS}/project/p1`;

const MODULE_TABS = {
  configurator: CONFIGURATOR_TABS,
  costing: COSTING_TABS,
  inventory: INVENTORY_TABS,
  items: ITEMS_TABS,
  lots: LOTS_TABS,
  maintenance: MAINTENANCE_TABS,
  people: PEOPLE_TABS,
  planning: PLANNING_TABS,
  production: PRODUCTION_TABS,
  purchasing: PURCHASING_TABS,
  quality: QUALITY_TABS,
  sales: SALES_TABS,
  scheduling: SCHEDULING_TABS,
  service: SERVICE_TABS,
  training: TRAINING_TABS,
} as const;

/** Addresses that only send people on, or draw no top bar. */
const NO_SCREEN = new Set([
  "/dashboard",
  "/dashboard/workspace/create",
  "/dashboard/workspace/$workspaceId/project/$projectId",
  "/dashboard/settings/account",
  "/dashboard/settings/instance",
  "/dashboard/settings/workspace",
]);

function dashboardRoutes() {
  const tree = readFileSync(
    resolve(__dirname, "../../routeTree.gen.ts"),
    "utf8",
  );
  const start = tree.indexOf("interface FileRoutesByFullPath");
  const block = tree.slice(start, tree.indexOf("\n}", start));
  const paths = [...block.matchAll(/'(\/dashboard[^']*)'/g)].map(([, path]) =>
    path.replace(/(.)\/$/, "$1"),
  );
  return [...new Set(paths)].filter((path) => !NO_SCREEN.has(path));
}

/** The text of a static "tips:a.b" key, or undefined. */
function textOf(key: string) {
  const [namespace, path] = key.split(":");
  return path
    .split(".")
    .reduce<unknown>(
      (at, part) => (at as Record<string, unknown> | undefined)?.[part],
      (en as Record<string, unknown>)[namespace],
    );
}

describe("every screen has hints", () => {
  it("finds the routes", () => {
    expect(dashboardRoutes().length).toBeGreaterThan(150);
  });

  it.each(dashboardRoutes())("%s", (route) => {
    const module = route.split("/")[4] as keyof typeof MODULE_TABS;
    const isModuleIndex = route.split("/").length === 5 && MODULE_TABS[module];
    const path = route
      .replace("$workspaceId", "w1")
      .replace("$module", "quality")
      .replace(/\$\w+/g, "x1");
    const tab = isModuleIndex ? MODULE_TABS[module][0] : null;
    expect(hintScreen(path, tab)).not.toBeNull();
  });

  it.each(
    Object.entries(MODULE_TABS).flatMap(([module, tabs]) =>
      tabs.map((tab) => `${module}.${tab}`),
    ),
  )("the tab %s has its own", (id) => {
    const [module, tab] = id.split(".");
    expect(hintScreen(`${WS}/${module}`, tab)).toEqual({ id, set: id });
  });
});

describe("hint sets", () => {
  // Without one of these, someone who may not use the page's button would
  // light the bulb and see nothing.
  const ALWAYS = /^(page\.(title|tabs|tab\..+)|settings\.heading)$/;

  it.each(Object.entries(TIP_SETS))("%s", (id, steps) => {
    // Home explains the main menu, which is always there.
    if (id !== "home") {
      expect(steps.some((step) => ALWAYS.test(step.anchor))).toBe(true);
    }
    expect(new Set(steps.map((step) => step.anchor)).size).toBe(steps.length);
    for (const step of steps) {
      expect(textOf(step.text), step.text).toEqual(expect.any(String));
      const title = step.title ?? ANCHOR_NAMES[step.anchor];
      if (title) expect(textOf(title), title).toEqual(expect.any(String));
    }
  });
});

describe("hintScreen", () => {
  it("keeps each module tab apart", () => {
    expect(hintScreen(`${WS}/quality`, "gauges")?.id).toBe("quality.gauges");
    expect(hintScreen(`${WS}/quality`, null)).toBeNull();
  });

  it("tells the board from the list, which share an address", () => {
    expect(hintScreen(`${PROJECT}/board`, "view:board")?.id).toBe("board");
    expect(hintScreen(`${PROJECT}/board`, "view:list")?.id).toBe("list");
  });

  it("shares hints between tabs and modules that explain the same", () => {
    expect(hintScreen(`${WS}/my-work`, "created")).toEqual({
      id: "myWork.created",
      set: "myWork",
    });
    expect(hintScreen("/dashboard/settings/workspace/sales", null)).toEqual({
      id: "settings.module/sales",
      set: "settings.module",
    });
  });

  it("has none outside the app and on the form for a new workspace", () => {
    expect(hintScreen("/auth/sign-in", null)).toBeNull();
    expect(hintScreen("/dashboard/workspace/create", null)).toBeNull();
  });
});
