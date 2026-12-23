import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import {
  buildSettingsCatalog,
  type SettingsCatalogContext,
  searchSettings,
} from "./settings-catalog";

// Keys come back as text; search words are made up per page so the search
// can be tested on them.
const WORDS: Record<string, string> = {
  "settings:hub.keywords.general": "company, paper, time zone",
  "settings:hub.keywords.inventory": "over-shipment, tolerance",
  "settings:hub.keywords.costing": "currency, lock date",
};
const t = ((key: string) => WORDS[key] ?? key) as unknown as TFunction;

const base: SettingsCatalogContext = {
  workspaceId: "w1",
  isGuest: false,
  isInstanceAdmin: false,
  canManageSettings: true,
  canDeleteWorkspace: true,
  canReadAuditLog: true,
  hasProjects: true,
  billingEnabled: false,
  aiManage: false,
  aiUse: false,
  enabledApps: [],
  modules: {},
};

const ids = (ctx: Partial<SettingsCatalogContext>) =>
  buildSettingsCatalog({ ...base, ...ctx }, t).map((group) => ({
    group: group.id,
    pages: group.entries.map((entry) => entry.id),
  }));

const all = { read: true, edit: true };

describe("buildSettingsCatalog", () => {
  it("groups the pages, in the shape's order", () => {
    expect(ids({}).map((group) => group.group)).toEqual([
      "workspace",
      "work",
      "security",
      "integrations",
      "account",
    ]);
  });

  it("has no manufacturing page while no app is on", () => {
    const groups = buildSettingsCatalog(base, t);
    const text = JSON.stringify(groups);
    for (const word of [
      "manufacturing",
      "sites",
      "units",
      "numbering",
      "shared-devices",
    ]) {
      expect(text).not.toContain(`"id":"${word}"`);
    }
  });

  it("lists each app that is on and readable, in the rail's order", () => {
    const groups = ids({
      enabledApps: ["costing", "inventory", "items", "quality"],
      modules: { items: all, inventory: all, costing: all },
    });
    expect(groups.find((group) => group.group === "manufacturing")).toEqual({
      group: "manufacturing",
      // Quality is on but this person can't read it.
      pages: ["sites", "units", "items", "inventory"],
    });
    // Costing is a work tool, so it sits with Work.
    expect(groups.find((group) => group.group === "work")?.pages).toContain(
      "costing",
    );
  });

  it("has no Manufacturing group with only Costing on", () => {
    const groups = ids({ enabledApps: ["costing"], modules: { costing: all } });
    expect(groups.map((group) => group.group)).not.toContain("manufacturing");
    const pages = groups.flatMap((group) => group.pages);
    expect(pages).toContain("costing");
    for (const id of ["sites", "units", "shared-devices"]) {
      expect(pages).not.toContain(id);
    }
  });

  it("lists a module for someone who may read but not change it", () => {
    const [entry] = buildSettingsCatalog(
      {
        ...base,
        canManageSettings: false,
        enabledApps: ["production"],
        modules: { production: { read: true, edit: false } },
      },
      t,
    )
      .flatMap((group) => group.entries)
      .filter((page) => page.id === "production");
    expect(entry?.to).toBe("/dashboard/settings/workspace/production");
  });

  it("lists printing and signatures only while a plant app is on", () => {
    const off = ids({ canReadPrinting: true }).flatMap((group) => group.pages);
    expect(off).not.toContain("printing");
    expect(off).not.toContain("signatures");
    const on = ids({
      enabledApps: ["items"],
      modules: { items: all },
      canReadPrinting: true,
    });
    expect(
      on.find((group) => group.group === "manufacturing")?.pages,
    ).toContain("printing");
    expect(on.find((group) => group.group === "security")?.pages).toContain(
      "signatures",
    );
    // Without printing:read the page stays out.
    const reader = ids({ enabledApps: ["items"], modules: { items: all } });
    expect(reader.flatMap((group) => group.pages)).not.toContain("printing");
  });

  it("lists sign-in security and OAuth apps for admins", () => {
    const groups = ids({});
    expect(groups.find((group) => group.group === "security")?.pages).toContain(
      "sign-in-security",
    );
    expect(
      groups.find((group) => group.group === "integrations")?.pages,
    ).toContain("oauth-apps");
  });

  it("keeps admin-only pages from people without the right", () => {
    const pages = ids({ canManageSettings: false }).flatMap(
      (group) => group.pages,
    );
    for (const id of [
      "webhooks",
      "slack",
      "approvals",
      "automation",
      "sign-in-security",
      "oauth-apps",
    ]) {
      expect(pages).not.toContain(id);
    }
    expect(pages).toContain("roles");
    expect(pages).toContain("general");
  });

  it("gives a guest their account and nothing of the workspace", () => {
    expect(ids({ isGuest: true })).toEqual([
      {
        group: "account",
        pages: [
          "information",
          "preferences",
          "notifications",
          "security",
          "developer",
          "account-slack",
        ],
      },
    ]);
  });

  it("adds the instance for instance admins, and AI pages when AI is on", () => {
    const pages = ids({
      isInstanceAdmin: true,
      aiManage: true,
      aiUse: true,
    }).flatMap((group) => group.pages);
    expect(pages).toEqual(
      expect.arrayContaining([
        "instance",
        "ai",
        "agents",
        "ai-governance",
        "ai-skills",
        "ai-memory",
      ]),
    );
  });
});

describe("searchSettings", () => {
  const groups = buildSettingsCatalog(
    {
      ...base,
      enabledApps: ["inventory", "costing"],
      modules: { inventory: all, costing: all },
    },
    t,
  );

  it("finds a page by its label, its group or its search words", () => {
    expect(searchSettings(groups, "paper").map((page) => page.id)).toEqual([
      "general",
    ]);
    expect(searchSettings(groups, "tolerance").map((page) => page.id)).toEqual([
      "inventory",
    ]);
    expect(
      searchSettings(groups, "settings:hub.groups.manufacturing").map(
        (page) => page.id,
      ),
    ).toEqual(["sites", "units", "inventory"]);
  });

  it("needs every word, ignores case and puts label matches first", () => {
    expect(searchSettings(groups, "LOCK date").map((page) => page.id)).toEqual([
      "costing",
    ]);
    expect(searchSettings(groups, "lock paper")).toEqual([]);
    const found = searchSettings(groups, "apps:inventory");
    expect(found[0]?.id).toBe("inventory");
    expect(found[0]?.groupLabel).toBe("settings:hub.groups.manufacturing");
  });

  it("finds nothing for an empty term", () => {
    expect(searchSettings(groups, "  ")).toEqual([]);
  });
});
