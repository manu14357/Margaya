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

/** A page of the demo company, as the person who works with it. */
const shot = (name, path, person, more = {}) => ({
  name,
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
  dialog("production/new-order", "production", "tomas", "New work order"),
  shot("production/settings", "production?tab=settings", "elena"),

  // ------------------------------------------------------------- inventory
  shot("inventory/documents", "inventory?tab=documents", "grace"),
  dialog(
    "inventory/new-document",
    "inventory?tab=documents",
    "grace",
    "New document",
  ),
  shot("inventory/movements", "inventory?tab=movements", "grace"),
  shot("inventory/picking", "inventory?tab=picking", "grace"),
  shot("inventory/counts", "inventory?tab=counts", "grace"),
  shot("inventory/kanban", "inventory?tab=kanban", "grace"),
  shot("inventory/settings", "inventory?tab=settings", "elena"),

  // ----------------------------------------------------------- maintenance
  dialog("maintenance/raise-order", "maintenance", "viktor", "Raise order"),
  shot("maintenance/plans", "maintenance?tab=plans", "viktor"),
  shot("maintenance/kpis", "maintenance?tab=kpis", "elena"),
  shot("maintenance/oee", "maintenance?tab=oee", "elena"),
  shot("maintenance/tools", "maintenance?tab=tools", "viktor"),
  shot("maintenance/report-problem", "maintenance/request", "amara", {
    viewport: { width: 1024, height: 1180 },
  }),

  // ------------------------------------------------------- sell and service
  dialog(
    "customers/new-customer",
    "sales?tab=customers",
    "marcus",
    "New customer",
  ),
  shot("sales/quotes", "sales?tab=quotes", "marcus"),
  shot("sales/settings", "sales?tab=settings", "elena"),
  shot("service/contracts", "service?tab=contracts", "elena"),
  shot("service/plans", "service?tab=plans", "elena"),

  // ------------------------------------------------------- lots and buying
  shot("lots/recalls", "lots?tab=recalls", "hana"),
  shot("lots/settings", "lots?tab=settings", "elena"),
  shot("purchasing/suppliers", "purchasing?tab=suppliers", "ines"),
  shot("purchasing/settings", "purchasing?tab=settings", "elena"),
];
