/**
 * Screenshots for the work offline guide
 * (apps/docs/core/functional/work-offline.mdx): the offline bar, the
 * Changes on this device panel, Keep available offline in a project's menu,
 * and a task's changes waiting under its comment box.
 *
 * LOCAL DEVELOPMENT ONLY. The shots use the "Returns" project that
 * specs/approvals.mjs creates (it is set up on import), keep it available
 * offline in the shot's own browser, and then cut the network with
 * Playwright. What waits offline stays in that browser and is thrown away
 * with it, except in offline/outbox-panel: there the network comes back, so
 * its comment reaches the server (a new comment on "Restocking fee for an
 * opened sensor kit" each run), its move into Credit approved is refused for
 * lack of an approval, and its photo stays waiting behind that move.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.env.PRESS_API_URL ??= "http://127.0.0.1:1337";
process.env.PRESS_CLIENT_URL ??= "http://localhost:5173";
const { demo } = await import("./approvals.mjs");

const board = (seed) =>
  `/dashboard/workspace/${seed.workspace.id}/project/${demo.projectId}/board`;
const RESTOCK = "Restocking fee for an opened sensor kit";

/** Any small image stands for a photo taken on the floor. */
const PHOTO = readFileSync(
  fileURLToPath(
    new URL("../../../../web/public/favicon-96x96.png", import.meta.url),
  ),
);

/** Keeps the Returns project offline from its board, then cuts the network. */
async function keepAndGoOffline(page) {
  await page
    .getByRole("button", { name: "Keep available offline" })
    .first()
    .click();
  // The board's copy is written to the device a moment later.
  await page.waitForTimeout(2500);
  await page.context().setOffline(true);
  await page
    .getByText("You're offline")
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });
}

/** Adds tasks from the To Do column's Add task bar. */
async function addTasks(page, titles) {
  const input = page.getByPlaceholder("Add task…").first();
  await input.click();
  for (const title of titles) {
    await input.fill(title);
    await input.press("Enter");
    await page.getByText(title).first().waitFor({ state: "visible" });
  }
  await input.press("Escape");
  await page.evaluate(() => document.activeElement?.blur?.());
}

/** Opens a task from its card, scrolled down to its comment box. */
async function openTask(page, title) {
  await page.getByText(title).first().click();
  const sheet = page.getByRole("dialog");
  await sheet
    .getByText("Properties", { exact: false })
    .first()
    .waitFor({ state: "visible", timeout: 60_000 });
  // The activity and comment box load as they scroll into view.
  const box = await sheet.first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i += 1) {
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(300);
  }
  return sheet;
}

async function comment(page, sheet, text) {
  // The comment box is the sheet's last editor; its placeholder is CSS.
  const editor = sheet.locator("[contenteditable=true]").last();
  await editor.waitFor({ state: "visible", timeout: 60_000 });
  await editor.click();
  await page.keyboard.type(text);
  await sheet.getByRole("button", { name: "Submit comment" }).click();
  await sheet
    .getByText("Waiting on this device")
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });
}

async function attachPhoto(sheet) {
  await sheet.locator("[data-testid=task-attachment-input]").setInputFiles({
    name: "opened-sensor-kit.png",
    mimeType: "image/png",
    buffer: PHOTO,
  });
}

const COMMENT = "Counted 11 of 12 kits. One is missing its sensor.";

const hideToasts = (page) =>
  page.addStyleTag({
    content:
      "[data-sonner-toaster], [data-slot=toast-viewport] { display: none !important; }",
  });

const shots = [
  {
    name: "offline/indicator",
    url: board,
    ready: RESTOCK,
    viewport: { width: 1440, height: 520 },
    prepare: async (page) => {
      await keepAndGoOffline(page);
      await addTasks(page, [
        "Count returned stock in the cold room",
        "Photograph the damaged pallet labels",
      ]);
      await hideToasts(page);
    },
    clip: { x: 312, y: 0, width: 1128, height: 520 },
  },
  {
    name: "offline/outbox-panel",
    url: board,
    ready: RESTOCK,
    prepare: async (page) => {
      await keepAndGoOffline(page);
      const sheet = await openTask(page, RESTOCK);
      // Credit approved needs an approval this task doesn't have.
      await sheet.getByRole("button", { name: "To Do", exact: true }).click();
      // The status list opens in a portal, after everything else.
      await page.getByText("Credit approved", { exact: true }).last().click();
      await comment(page, sheet, COMMENT);
      await attachPhoto(sheet);
      await page.waitForTimeout(1000);
      await page.context().setOffline(false);
      // The move is refused, the comment waits behind it in the task's
      // order, and the photo (not part of that order) syncs.
      await page
        .getByText(/1 change needs attention/)
        .first()
        .waitFor({ state: "visible", timeout: 60_000 });
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "View changes" }).first().click();
      await page
        .getByRole("dialog", { name: "Changes on this device" })
        .getByText("Synced")
        .first()
        .waitFor({ state: "visible", timeout: 60_000 });
      await hideToasts(page);
    },
    // The panel is a full-height side sheet; its list ends well above.
    viewport: { width: 1440, height: 600 },
    clip: { selector: "[role=dialog]:has-text('Changes on this device')" },
  },
  {
    name: "offline/keep-offline-menu",
    url: board,
    ready: RESTOCK,
    keepPointer: true,
    prepare: async (page) => {
      const row = page
        .locator("[data-sidebar=menu-item]")
        .filter({ hasText: "Returns" })
        .first();
      await row.hover();
      await row
        .getByRole("button", { name: /More|Project actions|Options/ })
        .first()
        .click();
      await page
        .getByRole("menuitem", { name: "Keep available offline" })
        .waitFor({ state: "visible" });
    },
    clip: { x: 64, y: 200, width: 440, height: 560 },
  },
  {
    name: "offline/task-waiting-badge",
    url: board,
    ready: RESTOCK,
    prepare: async (page) => {
      await keepAndGoOffline(page);
      const sheet = await openTask(page, RESTOCK);
      await comment(page, sheet, COMMENT);
      await attachPhoto(sheet);
      await page.waitForTimeout(1000);
      await hideToasts(page);
      await sheet
        .getByText("Waiting on this device")
        .first()
        .scrollIntoViewIfNeeded();
    },
    clip: {
      selector:
        "[role=dialog] div:has(> section[aria-label='Waiting on this device'])",
      pad: 16,
    },
  },
];

// Docs screenshots are light mode only.
export default shots.map((shot) => ({ themes: ["light"], ...shot }));
