/**
 * Screenshots of the manufacturing screens the other sections don't show:
 * Costing, Planning, the Configurator, Training, the rest of Quality, Items,
 * Printing, record files and PDFs, signatures, floor operators, outside work,
 * batches and material requests, and the workspace's modules, sites, units and
 * numbering (apps/docs/core/manufacturing/costing.mdx, planning.mdx,
 * configurator-and-engineering.mdx, training.mdx, quality.mdx, items.mdx,
 * item-methods.mdx, labels-and-printers.mdx, record-files.mdx,
 * record-pdfs.mdx, electronic-signatures.mdx, floor-operators.mdx,
 * outside-work-and-batches.mdx, app-records.mdx, apps.mdx and
 * module-help.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. The records come from ../plant-details.mjs, which
 * looks each one up before it makes it. The print queue is answered in the
 * browser, because a real one needs label printers on the network. Dialogs
 * are filled for the picture and never sent.
 */

import { ensurePlantDetails } from "../plant-details.mjs";

// The items, orders and suppliers these pictures build on. Set
// DOCS_SHOTS_SEEDED=1 to skip them when an earlier run made them already.
if (!process.env.DOCS_SHOTS_SEEDED) {
  for (const section of [
    "mfg-guides-a",
    "mfg-guides-b",
    "mfg-roles",
    "mfg-extras",
    "people",
    "shared-devices",
  ]) {
    await import(`./${section}.mjs`);
  }
}
const demo = await ensurePlantDetails();

const VIEWPORT = { width: 1440, height: 900 };
const TABLET = { width: 1024, height: 1180 };
const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const settings = (page) => `/dashboard/settings/workspace/${page}`;
const DIALOG = { selector: "[role=dialog]", pad: 0 };

/** A page of the workspace, waiting for a text that shows its records. */
const screen = (name, path, ready, more = {}) => ({
  name,
  url: (seed) => `${ws(seed)}/${path}`,
  ready,
  viewport: VIEWPORT,
  ...more,
});
/** A page of the demo company (pnpm db:seed), which has months of history. */
const demoScreen = (name, path, ready, more = {}) =>
  screen(name, path, ready, { account: "demo:elena", ...more });
/** A page of the settings. */
const setting = (name, path, ready, more = {}) => ({
  name,
  url: settings(path),
  ready,
  viewport: VIEWPORT,
  ...more,
});
const click = (page, role, name) =>
  page.getByRole(role, { name }).first().click();
const dialogOf = (page) => page.getByRole("dialog").last();
/** Brings a heading or text to the top of the scrolling page. */
const toTop = async (page, text) => {
  await page
    .getByText(text, { exact: true })
    .first()
    .evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.mouse.move(900, 600);
  await page.mouse.wheel(0, -90);
};

/**
 * The browser's own PDF viewer draws the layout preview, and it draws only a
 * corner at the doubled scale of the captures. So a page of twice the size at
 * the normal scale draws it, without the viewer's toolbar, and its picture
 * takes the place of the frame.
 */
const showPdfPreview = async (page) => {
  const frame = page.locator("iframe[src^=blob]");
  await frame.waitFor();
  const box = await frame.boundingBox();
  const pdf = await frame.evaluate(async (element) => {
    const bytes = new Uint8Array(
      await (await fetch(element.src)).arrayBuffer(),
    );
    return btoa(
      Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""),
    );
  });
  const size = {
    width: Math.round(box.width * 2),
    height: Math.round(box.height * 2),
  };
  const context = await page
    .context()
    .browser()
    .newContext({ viewport: size, deviceScaleFactor: 1 });
  try {
    const viewer = await context.newPage();
    await viewer.goto(new URL("/robots.txt", page.url()).href);
    await viewer.evaluate((pdf) => {
      const bytes = Uint8Array.from(atob(pdf), (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(
        new Blob([bytes], { type: "application/pdf" }),
      );
      document.body.innerHTML = `<iframe src="${url}#toolbar=0&navpanes=0&view=FitH" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>`;
    }, pdf);
    await viewer.waitForTimeout(6_000);
    const picture = (await viewer.screenshot()).toString("base64");
    await frame.evaluate((element, picture) => {
      const image = new Image();
      image.src = `data:image/png;base64,${picture}`;
      image.className = element.className;
      element.replaceWith(image);
    }, picture);
  } finally {
    await context.close();
  }
};

/** Lights the bulb in the top bar: the hints and the setup panel show. */
const lightBulb = async (page) => {
  await click(page, "button", "Hints for this screen");
  await page.getByText("Setup checklist").first().waitFor();
};

export default [
  // --------------------------------------------------------------- costing
  screen("costing/projects", "costing?tab=projects", "Website relaunch"),
  screen(
    "costing/project",
    `costing/project/${demo.costedProject}`,
    "Budget and actual",
  ),
  screen(
    "costing/edit-budget",
    `costing/project/${demo.costedProject}`,
    "Budget and actual",
    {
      prepare: async (page) => {
        await click(page, "button", "Edit budget");
        await dialogOf(page).getByText("Hours budget").first().waitFor();
      },
      clip: DIALOG,
    },
  ),
  screen("costing/rates", "costing?tab=rates", "Workspace default"),
  screen("costing/add-rate", "costing?tab=rates", "Workspace default", {
    prepare: async (page) => {
      await click(page, "button", "Add rate");
      const dialog = dialogOf(page);
      await dialog.getByLabel(/^Per hour/).fill("42.50");
      await dialog.getByLabel("Note (optional)").fill("From the new year");
    },
    clip: DIALOG,
  }),
  screen("costing/expenses", "costing?tab=expenses", "Plug gauge, 25 H7", {
    prepare: async (page) => {
      await click(page, "combobox", "Filter by status");
      await click(page, "option", "All statuses");
      await page.getByText("Hydraulic hose set").first().waitFor();
    },
  }),
  screen("costing/add-expense", "costing?tab=expenses", "Plug gauge, 25 H7", {
    prepare: async (page) => {
      await click(page, "button", "Add expense");
      const dialog = dialogOf(page);
      await dialog.getByRole("combobox", { name: "Project" }).click();
      await click(page, "option", "Plant maintenance");
      await dialog.getByLabel("What was it for?").fill("Replacement bearings");
      await dialog.getByLabel(/^Amount/).fill("86.40");
    },
    clip: DIALOG,
  }),
  screen("costing/valuation", "costing?tab=valuation", "Drive belt, 1200 mm"),
  screen("costing/price-variance", "costing?tab=variance", /^Total variance/),
  screen("costing/billing", "costing?tab=billing", "Customer", {
    prepare: async (page) => {
      await click(page, "combobox", "Customer");
      await click(page, "option", "Lindqvist Packaging");
      await page.getByText("Mobile app").first().click();
      await click(page, "button", "Preview");
      await page.getByText("Total before tax").first().waitFor();
    },
  }),
  screen("costing/exports", "costing?tab=exports", "Earlier exports"),
  screen("costing/settings", "costing?tab=settings", "Lock date"),
  screen("costing/item-cost", `items/item/${demo.roller}?view=cost`, "Cost"),

  // -------------------------------------------------------------- planning
  screen("planning/worklist", "planning?tab=worklist", "Create order"),
  screen("planning/planned-orders", "planning?tab=planned", "Planned"),
  screen("planning/grid-week", "planning?tab=grids", "Wk", {
    prepare: async (page) => {
      const cells = page.locator("table td button, [role=gridcell] button");
      if ((await cells.count()) > 3) await cells.nth(3).click();
      await dialogOf(page).getByText("Needed").first().waitFor();
    },
  }),
  screen("planning/expected-demand", "planning?tab=forecast", "Import CSV"),
  screen("planning/settings", "planning?tab=settings", "Run every night"),
  screen(
    "planning/item",
    `items/item/${demo.roller}`,
    "How it is planned at this site",
    {
      prepare: (page) => toTop(page, "Buildable now from stock"),
    },
  ),

  // ---------------------------------------- configurator and engineering
  screen("configurator/materials", "configurator?tab=materials", "Round bar"),
  screen("configurator/substances", "configurator?tab=substances", "Cadmium"),
  screen(
    "configurator/engineering-bom",
    `items/item/${demo.roller}?view=engineering`,
    "Engineering BOM",
  ),
  screen(
    "configurator/compliance",
    `items/item/${demo.roller}?view=engineering`,
    "Compliance",
    { prepare: (page) => toTop(page, "Compliance") },
  ),
  screen(
    "configurator/formula",
    `items/item/${demo.formula}?view=engineering`,
    "Batch size",
    {
      prepare: async (page) => {
        await page.getByLabel("Scale to quantity").fill("500");
        await toTop(page, "Formula");
      },
    },
  ),

  // -------------------------------------------------------------- training
  screen("training/my-training", "training?tab=my", "Lock out a machine"),
  screen("training/courses", "training?tab=courses", "Lock out a machine"),
  screen(
    "training/learn-quiz",
    `training/learn/${demo.training}`,
    "What do you do first?",
  ),
  screen(
    "training/course",
    `training/courses/${demo.lockoutCourse}`,
    "Pass mark",
  ),
  screen(
    "training/edit-quiz",
    `training/courses/${demo.lockoutCourse}`,
    "Pass mark",
    { prepare: (page) => click(page, "button", "Edit quiz") },
  ),
  screen(
    "training/assign",
    `training/courses/${demo.lockoutCourse}`,
    "Pass mark",
    {
      prepare: async (page) => {
        await click(page, "button", "Assign");
        const dialog = dialogOf(page);
        await dialog.getByRole("combobox").first().click();
        await click(page, "option", "Sofia Duarte");
        await page.waitForTimeout(500);
        // Escape would close the dialog once the list is gone by itself.
        if (await page.getByRole("option").first().isVisible()) {
          await page.keyboard.press("Escape");
        }
        await dialog.locator('input[type="date"]').fill("2027-01-29");
        await dialog.getByLabel("Note").fill("Before your first late shift.");
      },
      clip: DIALOG,
    },
  ),

  // --------------------------------------------------------------- quality
  screen("quality/issues", "quality?tab=issues", "Coating too thin"),
  screen("quality/new-issue", "quality?tab=issues", "Coating too thin", {
    prepare: async (page) => {
      await click(page, "button", "New NCR");
      const dialog = dialogOf(page);
      await dialog.getByRole("combobox", { name: "Project" }).click();
      await click(page, "option", "Production");
      await dialog.getByLabel("What is wrong").fill("Weld seam cracked");
      await dialog
        .getByLabel("Details")
        .fill("Two frames of the morning shift, both at the lower corner.");
    },
    clip: DIALOG,
  }),
  screen("quality/actions", "quality?tab=actions", "Set the 14 rollers aside"),
  screen(
    "quality/inspections",
    "quality?tab=inspections",
    "Delivery note 90533",
    {
      prepare: async (page) => {
        const filters = page.getByRole("combobox");
        await filters.nth(0).click();
        await click(page, "option", /^All/);
        await page.getByText("Delivery note 90510").first().waitFor();
      },
    },
  ),
  screen(
    "quality/inspection-plan",
    `quality/plans/${demo.inspectionPlan}`,
    "Outside diameter",
  ),
  screen(
    "quality/lot-decision",
    `quality/lots/${demo.decidedLot}`,
    "Delivery note",
  ),
  screen("quality/documents", "quality?tab=documents", "Quality policy"),
  screen(
    "quality/risks",
    "quality?tab=risks",
    "Only one supplier for shaft seals",
  ),
  screen("quality/fmea", `quality/fmea/${demo.fmea}`, "Sealing lip torn"),
  screen("quality/suppliers", "quality?tab=suppliers", "Northgate Seals"),
  screen("quality/spc", "quality?tab=spc", "Outside diameter", {
    prepare: (page) => page.getByText("Outside diameter").first().click(),
  }),
  screen("quality/gauges", "quality?tab=gauges", "Digital caliper, 150 mm"),
  screen(
    "quality/import-gauges",
    "quality?tab=gauges",
    "Digital caliper, 150 mm",
    {
      prepare: async (page) => {
        await click(page, "button", "Import CSV");
        await dialogOf(page).getByText("Download a template").waitFor();
      },
      clip: DIALOG,
    },
  ),
  screen(
    "quality/gauge",
    `quality/gauges/${demo.calibratedGauge}`,
    "Calibration records",
  ),
  screen(
    "quality/record-calibration",
    `quality/gauges/${demo.calibratedGauge}`,
    "Calibration records",
    {
      prepare: async (page) => {
        await click(page, "button", "Record calibration");
        const dialog = dialogOf(page);
        await dialog.getByLabel("Standard used").fill("Foil set FS-3");
      },
      clip: DIALOG,
    },
  ),
  demoScreen("quality/dashboard", "quality?tab=dashboard", "Open NCRs"),
  screen(
    "quality/drawing-balloons",
    `quality/drawings/${demo.drawing}`,
    "Pump housing flange",
    { prepare: (page) => page.waitForTimeout(2_500) },
  ),
  screen("quality/settings", "quality?tab=settings", "NCR types"),

  // ------------------------------------------- printing, PDFs and signing
  setting("printing/labels", "printing?tab=labels", "Shelf label, 60 x 40"),
  setting(
    "printing/designer",
    `printing/labels/${demo.labelDesign}`,
    "Default design for this kind",
    {
      prepare: (page) =>
        page
          .getByRole("application", { name: "Label canvas" })
          .getByRole("button")
          .nth(1)
          .click(),
      keepPointer: true,
    },
  ),
  setting("printing/printers", "printing?tab=printers", "Coating line"),
  setting("printing/add-printer", "printing?tab=printers", "Coating line", {
    prepare: async (page) => {
      await click(page, "button", "Add printer");
      const dialog = dialogOf(page);
      await dialog.getByLabel("Name").fill("Packing bench");
      await dialog.getByLabel("Address").fill("labels-packing.example");
    },
    clip: DIALOG,
  }),
  setting("printing/pdf-layouts", "printing?tab=pdf", "Header text", {
    prepare: showPdfPreview,
  }),
  setting("signatures/settings", "signatures", "Change request releases"),

  // ----------------------------------------------- the floor and the store
  setting("shared-devices/operators", "shared-devices", "Marek Nowak", {
    prepare: (page) => toTop(page, "Devices"),
  }),
  setting("shared-devices/add-operator", "shared-devices", "Marek Nowak", {
    prepare: async (page) => {
      await click(page, "button", "Add operator");
      await dialogOf(page).getByLabel("Name").fill("Anneke Visser");
    },
    clip: DIALOG,
  }),
  screen("production/batches", "production?tab=batches", "Same oven"),
  screen(
    "production/material-requests",
    "production?tab=requests",
    "Coating compound",
  ),
  screen(
    "production/ask-material",
    `production/floor/operations/${demo.materialOperation}`,
    "Request material",
    {
      prepare: async (page) => {
        await click(page, "button", "Request material");
        const dialog = dialogOf(page);
        await dialog.getByRole("combobox").first().click();
        await click(page, "option", /Shaft seal kit/);
        await dialog.getByLabel(/^Quantity/).fill("6");
      },
      viewport: TABLET,
    },
  ),
  demoScreen(
    "production/time-analysis",
    "production?tab=analysis",
    "Actual minutes per order",
  ),
  screen(
    "production/instructions",
    "production?tab=instructions",
    "Instructions",
  ),
  screen("inventory/handling-units", "inventory?tab=units", /^05012345/, {
    prepare: async (page) => {
      await page
        .getByText(/^05012345/)
        .first()
        .click();
      await page.getByText("Kestrel Marine, order KM-4471").first().waitFor();
      const inside = page.getByRole("tab", { name: "Units inside" });
      if (await inside.isVisible()) await inside.click();
    },
  }),

  // --------------------------------------------------------------- records
  screen("items/list", "items", "Guide roller, coated"),
  screen("items/new-item", "items", "Guide roller, coated", {
    prepare: async (page) => {
      await click(page, "button", "New item");
      await dialogOf(page)
        .getByLabel("Name")
        .first()
        .fill("Spacer ring, 60 mm");
    },
    clip: DIALOG,
  }),
  screen("items/categories", "items?tab=categories", "Bought parts"),
  screen("items/settings", "items?tab=settings", "Material numbers"),
  screen(
    "records/files",
    `items/item/${demo.pump}?view=files`,
    "casting-certificate-3.1.pdf",
  ),
  screen(
    "records/file-details",
    `items/item/${demo.pump}?view=files`,
    "casting-certificate-3.1.pdf",
    {
      prepare: async (page) => {
        await click(page, "button", /^Actions for casting/);
        await click(page, "menuitem", "Edit details");
        await dialogOf(page).getByText("Who can open it").first().waitFor();
      },
      clip: DIALOG,
    },
  ),
  screen("records/file-library", "files", "bearing-block.stl"),
  screen("records/fields-tags", `items/item/${demo.pump}`, "Drawing number", {
    prepare: (page) => toTop(page, "Custom fields"),
  }),
  setting("records/numbering", "numbering", "Number sequences"),
  setting("records/sites", "sites", "Leeds plant"),
  setting("records/units", "units", "Conversions"),
  screen("people/contractors", "people?tab=contractors", "Ines Carvalho"),
  screen("people/suggestions", "people?tab=suggestions", "second scanner"),

  screen("items/method", `items/item/${demo.pump}?view=method`, "Press in"),
  screen(
    "items/revisions",
    `items/item/${demo.pump}?view=revisions`,
    "New revision",
  ),
  screen("items/change-request", "items?tab=changes", "Widen the bearing", {
    prepare: async (page) => {
      await page.getByText("Widen the bearing seat tolerance").first().click();
      await page.getByText("Send for review").first().waitFor();
    },
  }),
  screen("items/new-change", "items?tab=changes", "Widen the bearing", {
    prepare: async (page) => {
      await click(page, "button", "New change request");
      const dialog = dialogOf(page);
      await dialog.getByLabel("Title").fill("Longer end caps on the rollers");
      await dialog
        .getByLabel("Reason for the change")
        .fill("Customers ask for a deeper seat. The caps work loose.");
    },
    clip: DIALOG,
  }),
  demoScreen("purchasing/requests", "purchasing?tab=requests", "Requests"),
  screen("purchasing/returns", "purchasing?tab=returns", "Brightwell"),
  demoScreen("purchasing/quotes", "purchasing?tab=quotes", "RFQ-"),
  screen("printing/print-label", `items/item/${demo.pump}`, "Drawing number", {
    prepare: async (page) => {
      // The menu of the page itself, not the More tab.
      await page.getByRole("button", { name: "More actions" }).last().click();
      await click(page, "menuitem", "Print label");
      await dialogOf(page).getByText("Copies").first().waitFor();
    },
    clip: DIALOG,
  }),
  screen(
    "records/file-preview",
    `items/item/${demo.pump}?view=files`,
    "casting-certificate-3.1.pdf",
    {
      prepare: async (page) => {
        await click(page, "button", /^Actions for pump-housing/);
        await click(page, "menuitem", "Preview");
        await page.waitForTimeout(3_000);
      },
    },
  ),
  // The dialog of a step that needs a signature. The server's settings stay
  // as they are; only this browser is told that calibrations are signed.
  screen(
    "signatures/sign-step",
    `quality/gauges/${demo.calibratedGauge}`,
    "Calibration records",
    {
      before: (page) =>
        page.route("**/api/signatures/workspace/*/settings", async (route) => {
          const answer = await route.fetch();
          const body = await answer.json();
          for (const kind of body.kinds) {
            if (kind.kind === "calibration_record") kind.required = true;
          }
          await route.fulfill({ response: answer, json: body });
        }),
      prepare: async (page) => {
        await click(page, "button", "Record calibration");
        const dialog = dialogOf(page);
        await dialog.getByLabel("Standard used").fill("Foil set FS-3");
        await dialog
          .getByLabel("Password")
          .evaluate((element) => element.scrollIntoView({ block: "center" }));
      },
      clip: DIALOG,
    },
  ),

  // ----------------------------------------------------------- module help
  screen("module-help/intro-card", "costing", "Website relaunch", {
    prepare: lightBulb,
  }),
  screen("module-help/glossary", "costing", "Website relaunch", {
    prepare: async (page) => {
      await lightBulb(page);
      await click(page, "button", "Glossary");
      await dialogOf(page).waitFor();
    },
    clip: DIALOG,
  }),
];
