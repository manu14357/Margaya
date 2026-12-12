import { APP_KEYS } from "@margaya/apps";
import { resourceAreas, statement } from "@margaya/permissions";
import { describe, expect, it } from "vitest";
import {
  areaPairs,
  buildCatalog,
  matrixCsv,
  resourceShown,
} from "./permission-catalog";

const labels = {
  resource: (resource: string) => resource,
  action: (resource: string, action: string) => `${action} ${resource}`,
  description: (resource: string, action: string) =>
    resource === "stock" && action === "adjust" ? "Correct and scrap" : "",
};
const base = { hidden: new Set(["team"]), labels };

describe("permission catalog", () => {
  it("names only real apps for every resource", () => {
    for (const resource of Object.keys(statement)) {
      for (const app of resourceAreas[resource as keyof typeof statement].apps)
        expect(APP_KEYS).toContain(app);
    }
  });

  it("lists everything without an app filter, and hides teams", () => {
    const areas = buildCatalog({ ...base, enabledApps: null });
    const resources = areas.flatMap((area) =>
      area.resources.map((r) => r.resource),
    );
    expect(resources).toContain("work_order");
    expect(resources).not.toContain("team");
    expect(areas.map((area) => area.area)).toEqual([
      "work",
      "make",
      "stock",
      "buy",
      "sell",
      "quality",
      "maintenance",
      "people",
      "admin",
    ]);
  });

  it("keeps work and admin with no app on, until Show all", () => {
    const none = new Set<string>();
    expect(
      buildCatalog({ ...base, enabledApps: none }).map((area) => area.area),
    ).toEqual(["work", "admin"]);
    expect(
      buildCatalog({ ...base, enabledApps: none, showAll: true }),
    ).toHaveLength(9);
    expect(resourceShown("customer", new Set(["service"]))).toBe(true);
    expect(resourceShown("sales_quote", new Set(["service"]))).toBe(false);
    expect(resourceShown("cost", new Set(["costing"]))).toBe(true);
  });

  it("shows stored rights the vocabulary lacks, under admin", () => {
    const areas = buildCatalog({
      ...base,
      enabledApps: null,
      extra: [{ plugin: ["run"] }],
    });
    const admin = areas.find((area) => area.area === "admin");
    expect(admin?.resources.map((r) => r.resource)).toContain("plugin");
  });

  it("searches labels, descriptions and ids", () => {
    const find = (search: string) =>
      buildCatalog({ ...base, enabledApps: null, search }).flatMap((area) =>
        areaPairs(area).map((pair) => pair.join(":")),
      );
    expect(find("scrap")).toEqual(["stock:adjust"]);
    expect(find("lot:hold")).toEqual(["lot:hold"]);
    // A resource name match keeps all of its actions.
    expect(find("rfq")).toEqual([
      "rfq:create",
      "rfq:read",
      "rfq:update",
      "rfq:delete",
      "rfq:send",
    ]);
  });

  it("writes the matrix as CSV, safe for spreadsheets", () => {
    const areas = buildCatalog({ ...base, enabledApps: null, search: "lot:" });
    const csv = matrixCsv({
      areas,
      roles: [
        { name: "a", label: "=evil", permissions: { lot: ["read"] } },
        { name: "b", label: 'Floor, "B"', permissions: {} },
      ],
      headers: { area: "Area", resource: "Resource", permission: "Permission" },
      areaLabel: (area) => area,
      yes: "Yes",
      no: "No",
    });
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe(`Area,Resource,Permission,id,'=evil,"Floor, ""B"""`);
    expect(lines[1]).toBe("stock,lot,read lot,lot:read,Yes,No");
    expect(lines).toHaveLength(5);
  });
});
