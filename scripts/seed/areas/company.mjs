// Workspace settings: sites, units, groups, the company profile and the
// labels every project shares.

import { DOMAIN, SITES } from "../company.mjs";
import { rowsOf } from "../lib/client.mjs";
import { day } from "../lib/dates.mjs";

export const title = "Company";

const LABELS = [
  ["design", "Design", "pink"],
  ["website", "Website", "teal"],
  ["app", "App", "purple"],
  ["bug", "Bug", "red"],
  ["docs", "Documentation", "gray"],
  ["research", "Research", "yellow"],
  ["customer", "Customer", "green"],
  ["safety", "Safety", "orange"],
  ["tooling", "Tooling", "dark-gray"],
];

export async function run(ctx) {
  const ws = `/workspace/${ctx.id}`;

  await ctx.scene("company.settings", async (s) => {
    await s.put("elena", `${ws}/kind`, { kind: "both" });
    await s.patch("elena", `${ws}/settings`, {
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      workingDays: [1, 2, 3, 4, 5],
      holidays: [day(24), day(52)],
      allowPublicPages: true,
    });
    await s.patch("elena", `${ws}/company-profile`, {
      legalName: "Fernhollow Pumps Ltd (demo)",
      addressLine1: "12 Mill Road",
      city: "Fernhollow",
      region: "North County",
      postalCode: "FH1 4PM",
      country: "GB",
      phone: "+44 1632 960120",
      email: `hello@${DOMAIN}`,
      website: `https://www.${DOMAIN}`,
      taxId: "DEMO-0000000",
      currency: "EUR",
      paperSize: "a4",
    });
  });

  await ctx.scene("company.apps", async (s) => {
    const { apps } = await s.get("elena", `${ws}/apps`);
    for (const app of apps ?? []) {
      if (!app.enabled) {
        await s.put("elena", `${ws}/apps/${app.key}`, { enabled: true });
      }
    }
  });

  // Money first: rates, costs and orders below are in this currency.
  await ctx.scene("company.money", async (s) => {
    const costing = `/costing/workspace/${ctx.id}`;
    await s.put("elena", `${costing}/settings`, { currency: "EUR" });
    for (const [currency, rate] of [
      ["USD", "0.92"],
      ["GBP", "1.17"],
    ]) {
      await s.post("elena", `${costing}/exchange-rates`, {
        currency,
        rate,
        validFrom: day(-180),
      });
    }
    const taxes = {};
    for (const [key, code, name, ratePercent] of [
      ["full", "STD", "Standard rate", "20"],
      ["low", "RED", "Reduced rate", "5"],
      ["none", "EXP", "Export, no tax", "0"],
    ]) {
      const tax = await s.post(
        "elena",
        `/finance/workspace/${ctx.id}/tax-codes`,
        { code, name, ratePercent, appliesTo: "both" },
      );
      taxes[key] = tax.id;
    }
    return taxes;
  });

  await ctx.scene("sites", async (s) => {
    const made = {};
    const existing = rowsOf(await s.get("elena", `${ws}/sites`));
    for (const [key, site] of Object.entries(SITES)) {
      made[key] =
        existing.find((row) => row.code === site.code)?.id ??
        (await s.post("elena", `${ws}/sites`, site)).id;
    }
    return made;
  });

  await ctx.scene("units", async (s) => {
    await s.post("elena", `${ws}/units/system`, { system: "metric" });
    const units = rowsOf(await s.get("elena", `${ws}/units`), "units");
    return Object.fromEntries(units.map((unit) => [unit.code, unit.id]));
  });

  await ctx.scene("groups", async (s) => {
    const made = {};
    for (const [key, name, members] of [
      ["quality", "Quality team", ["hana", "maya", "daniel"]],
      ["maintenance", "Maintenance crew", ["viktor", "maya", "amara"]],
      ["purchasing", "Purchasing", ["ines", "omar", "grace"]],
      ["leads", "Leadership", ["elena", "daniel", "maya", "omar"]],
    ]) {
      const group = await s.post("elena", `${ws}/groups`, {
        name,
        memberIds: ctx.uids(...members),
      });
      made[key] = group.id;
    }
    return made;
  });

  await ctx.scene("labels", async (s) => {
    const made = {};
    for (const [key, name, color] of LABELS) {
      const label = await s.post("elena", "/label", {
        name,
        color,
        workspaceId: ctx.id,
      });
      made[key] = label.id;
    }
    return made;
  });
}
