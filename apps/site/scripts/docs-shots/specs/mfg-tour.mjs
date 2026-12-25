/**
 * Screenshots of module tabs and dialogs from the demo company of
 * `pnpm db:seed` (scripts/seed), which has months of history: work orders,
 * stock, maintenance, service and lots
 * (apps/docs/core/manufacturing/production.mdx, inventory.mdx,
 * inventory-counts-and-scanning.mdx, maintenance.mdx, service.mdx, lots.mdx,
 * customers.mdx, sales.mdx and purchasing.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. Run `pnpm db:seed` first. This file makes no
 * records: it opens lists, and dialogs that are never sent.
 */

const VIEWPORT = { width: 1440, height: 900 };
const DIALOG = { selector: "[role=dialog]", pad: 0 };
const dialogOf = (page) => page.getByRole("dialog").last();

/** What a list or settings page shows once it has loaded. */
const READY = {
  "inventory/documents": /RC-000/,
  "inventory/movements": /Issued to work/,
  "inventory/picking": /To pick/,
  "inventory/counts": /CT-000/,
  "inventory/kanban": /KB-000/,
  "inventory/settings": /Reasons/,
  "production/settings": /Make serial numbers/,
  "maintenance/plans": /weekly check/,
  "maintenance/kpis": /Failure modes/,
  "maintenance/oee": /Performance/,
  "maintenance/tools": /TL-000/,
  "maintenance/report-problem": /Send report/,
  "sales/quotes": /QT-000/,
  "sales/settings": /Reasons a deal is lost/,
  "service/contracts": /SC-000/,
  "service/plans": /Next due/,
  "lots/recalls": /RCL-/,
  "lots/settings": /Show as expiring soon/,
  "purchasing/suppliers": /SU-000/,
  "purchasing/settings": /Supplier stages/,
};

/** A page of the demo company, as the person who works with it. */
const shot = (name, path, person, more = {}) => ({
  name,
  ready: READY[name],
  account: `demo:${person}`,
  url: (seed) => `/dashboard/workspace/${seed.workspace.id}/${path}`,
  viewport: VIEWPORT,
  ...more,
});
/** The dialog behind the page's main button. */
const dialog = (name, path, person, button, fill) =>
  shot(name, path, person, {
    prepare: async (page) => {
      await page.getByRole("button", { name: button }).first().click();
      await dialogOf(page).waitFor();
      await fill?.(dialogOf(page), page);
    },
    clip: DIALOG,
  });

export default [
  // ------------------------------------------------------------ production
  dialog(
    "production/new-order",
    "production",
    "elena",
    "New work order",
    async (form, page) => {
      await form.getByRole("combobox").first().click();
      await page
        .getByRole("option", { name: /^Coolant pump CP-200/ })
        .first()
        .click();
      await form.getByLabel(/^Quantity/).fill("20");
    },
  ),
  shot("production/settings", "production?tab=settings", "elena"),

  // ------------------------------------------------------------- inventory
  shot("inventory/documents", "inventory?tab=documents", "elena"),
  dialog(
    "inventory/new-document",
    "inventory?tab=documents",
    "elena",
    "New document",
  ),
  shot("inventory/movements", "inventory?tab=movements", "elena"),
  shot("inventory/picking", "inventory?tab=picking", "elena"),
  shot("inventory/counts", "inventory?tab=counts", "elena"),
  shot("inventory/kanban", "inventory?tab=kanban", "elena"),
  shot("inventory/settings", "inventory?tab=settings", "elena"),

  // ----------------------------------------------------------- maintenance
  dialog(
    "maintenance/raise-order",
    "maintenance",
    "elena",
    "Raise order",
    async (form) => {
      await form
        .getByLabel("What's wrong?")
        .fill("Coolant leaks under the milling centre");
      await form
        .getByLabel("Details")
        .fill("A puddle of a hand's width after an hour. The pump is louder.");
    },
  ),
  shot("maintenance/plans", "maintenance?tab=plans", "elena"),
  shot("maintenance/kpis", "maintenance?tab=kpis", "elena"),
  shot("maintenance/oee", "maintenance?tab=oee", "elena"),
  shot("maintenance/tools", "maintenance?tab=tools", "elena"),
  shot("maintenance/report-problem", "maintenance/request", "amara", {
    viewport: { width: 1024, height: 1180 },
  }),

  // ------------------------------------------------------- sell and service
  dialog(
    "customers/new-customer",
    "sales?tab=customers",
    "elena",
    "New customer",
  ),
  shot("sales/quotes", "sales?tab=quotes", "elena"),
  shot("sales/settings", "sales?tab=settings", "elena"),
  shot("service/contracts", "service?tab=contracts", "elena"),
  shot("service/plans", "service?tab=plans", "elena"),

  // ------------------------------------------------------- lots and buying
  shot("lots/recalls", "lots?tab=recalls", "elena"),
  shot("lots/settings", "lots?tab=settings", "elena"),
  shot("purchasing/suppliers", "purchasing?tab=suppliers", "elena"),
  shot("purchasing/settings", "purchasing?tab=settings", "elena"),
];
