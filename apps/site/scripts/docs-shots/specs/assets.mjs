/**
 * Screenshots for the asset and location register and for QR codes and
 * labels (apps/docs/core/functional/assets-and-locations.mdx and
 * qr-codes-and-labels.mdx): the register's list and location tree, an
 * asset's page, the CSV import check, the task's asset picker, the Print
 * labels dialogs, a task's QR code and a printed label sheet.
 *
 * LOCAL DEVELOPMENT ONLY. The register, the "Plant maintenance" project and
 * its tasks and inspections come from ensureLineDemo() in inspections.mjs,
 * which creates them the first time and reuses them afterwards. The import
 * shot only checks a file (nothing is written) and no label is printed:
 * window.print is stubbed and the printed page is shown with print media.
 */

import { ensureLineDemo } from "./inspections.mjs";

// capture.mjs calls url(seed) synchronously and the urls need the seeded
// ids, so the seed runs when the spec loads.
const demo = await ensureLineDemo();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const register = (seed) => `${ws(seed)}/assets`;
const DIALOG = { selector: "[role=dialog]", pad: 0 };

const IMPORT_CSV = `code,name,kind,parent_code,status,external_ref
DK-03,Dock door 3,location,LDS-W,in_service,
FL-07,Forklift FL-07,asset,LDS-W,in_service,EQ-20007
PR-05,Press 5,asset,LDS-A-L2,in_service,EQ-10043`;

async function selectAssets(page, names) {
  for (const name of names) {
    await page.getByRole("checkbox", { name: `Select ${name}` }).click();
  }
}

/** Opens a task's sheet on the maintenance board. */
const taskSheet = (seed, key) =>
  `${ws(seed)}/project/${demo.project.id}/board?taskId=${demo.tasks[key].id}`;

const shots = [
  // ---------------------------------------------------------- the register
  {
    name: "assets/register-list",
    url: register,
    ready: "Forklift FL-03",
  },
  {
    name: "assets/locations-tree",
    url: register,
    ready: "Forklift FL-03",
    prepare: async (page) => {
      await page.getByText("Locations", { exact: true }).first().click();
      await page.getByRole("tree").waitFor({ state: "visible" });
    },
  },
  {
    name: "assets/asset-page",
    url: (seed) => `${register(seed)}/${demo.assets["FL-03"]}`,
    ready: "Serial number",
    clip: { x: 312, y: 0, width: 1128, height: 700 },
  },
  {
    name: "assets/import-check",
    url: register,
    ready: "Forklift FL-03",
    prepare: async (page) => {
      await page.getByRole("button", { name: "Import CSV" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator("textarea").fill(IMPORT_CSV);
      await dialog.getByRole("button", { name: "Check file" }).click();
      await dialog.getByText(/^Ready:/).waitFor({ state: "visible" });
    },
    clip: DIALOG,
  },
  {
    name: "assets/labels-dialog",
    url: register,
    ready: "Forklift FL-03",
    prepare: async (page) => {
      await selectAssets(page, ["Forklift FL-03", "Forklift FL-05", "Press 4"]);
      await page.getByRole("button", { name: /^Print 3 labels/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("radio").nth(1).click();
      await dialog.getByRole("combobox").click();
      await page
        .getByRole("option", { name: "Plant maintenance", exact: true })
        .click();
      await dialog
        .getByRole("combobox")
        .getByText("Plant maintenance")
        .waitFor({ state: "visible" });
    },
    clip: DIALOG,
  },

  // ------------------------------------------------------- a task's assets
  {
    name: "assets/task-asset-picker",
    url: (seed) => taskSheet(seed, "alarm"),
    ready: "Fix the reversing alarm on FL-03",
    prepare: async (page) => {
      await page
        .getByRole("button", { name: /Assets and locations/ })
        .first()
        .click();
      await page
        .getByText("Available in this project")
        .first()
        .waitFor({ state: "visible" });
    },
    keepPointer: true,
    clip: { x: 880, y: 250, width: 560, height: 650 },
  },

  // ------------------------------------------------------ QR codes, labels
  {
    name: "qr/task-qr-dialog",
    url: (seed) => taskSheet(seed, "fl03"),
    ready: "Pre-shift check: Forklift FL-03",
    prepare: async (page) => {
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /More actions/ })
        .first()
        .click();
      await page.getByRole("menuitem", { name: /QR code/ }).click();
      await page
        .getByRole("button", { name: "Print label" })
        .waitFor({ state: "visible" });
    },
    clip: {
      selector: "[role=dialog]:has(button:has-text('Print label'))",
      pad: 0,
    },
  },
  {
    name: "qr/label-sheet-dialog",
    url: register,
    ready: "Forklift FL-03",
    prepare: async (page) => {
      await selectAssets(page, ["Forklift FL-03", "Forklift FL-05", "Press 4"]);
      await page.getByRole("button", { name: /^Print 3 labels/ }).click();
      await page.getByRole("button", { name: "Next" }).click();
      await page
        .getByRole("dialog", { name: "Print QR labels" })
        .waitFor({ state: "visible" });
    },
    clip: DIALOG,
  },
  {
    name: "qr/printed-sheet",
    url: register,
    ready: "Forklift FL-03",
    // An A4 page at 96 dpi is 794 px wide.
    viewport: { width: 794, height: 1123 },
    before: async (page) => {
      await page.addInitScript(() => {
        window.print = () => {};
      });
    },
    prepare: async (page) => {
      await selectAssets(page, [
        "Forklift FL-03",
        "Forklift FL-05",
        "Press 4",
        "Press 5",
        "Conveyor C12",
        "Dock door 2",
      ]);
      await page.getByRole("button", { name: /^Print 6 labels/ }).click();
      await page.getByRole("button", { name: "Next" }).click();
      const dialog = page.getByRole("dialog", { name: "Print QR labels" });
      await dialog.getByRole("button", { name: "Print" }).click();
      await page.emulateMedia({ media: "print" });
      await page
        .locator("[data-slot=qr-label-page]")
        .first()
        .waitFor({ state: "visible" });
    },
    clip: { x: 0, y: 0, width: 794, height: 340 },
  },
];

// Docs screenshots are light mode only.
export default shots.map((shot) => ({ themes: ["light"], ...shot }));
