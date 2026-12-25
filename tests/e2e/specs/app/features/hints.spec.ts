import type { Page } from "@playwright/test";
import { expect, test } from "../../../fixtures";
import { createWorld, type World } from "../../../helpers/api-kit";
import { authFile } from "../../../helpers/auth";
import { projectPath } from "./_support";

// The light bulb in the top bar: hints for the screen on show, off until lit
// and only ever on for that screen.

const bulb = (page: Page) =>
  page.getByRole("button", { name: "Hints for this screen" });
const markers = (page: Page) => page.locator('[data-slot="hints-marker"]');
const card = (page: Page) => page.locator('[data-slot="hints-card"]');

const overlap = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

test.describe("on a project", () => {
  test.use({ storageState: authFile("owner") });

  test("lights one screen, explains it and goes out", async ({
    page,
    seed,
  }) => {
    await page.goto(projectPath(seed.projects.web.id, "board"));
    await expect(bulb(page)).toHaveAttribute("aria-pressed", "false");
    await expect(markers(page)).toHaveCount(0);
    // The columns bring the last control a hint points at.
    await expect(
      page.locator('[data-tip="board.addTask"]').first(),
    ).toBeVisible();

    await bulb(page).click();
    await expect(bulb(page)).toHaveAttribute("aria-pressed", "true");
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toContainText("1 of");
    expect(await markers(page).count()).toBeGreaterThan(1);

    // The card explains its control without covering it.
    const total = await markers(page).count();
    for (let i = 0; i < total; i++) {
      const ring = page.locator('[data-slot="hints-ring"]');
      const [at, control] = [
        await card(page).boundingBox(),
        await ring.boundingBox(),
      ];
      if (!at || !control) throw new Error("the hint has no place");
      expect(overlap(at, control)).toBe(false);
      await card(page)
        .getByRole("button", { name: i === total - 1 ? "Done" : "Next" })
        .click();
    }
    await expect(card(page)).toHaveCount(0);
    await expect(markers(page)).toHaveCount(total);

    // Another view of the project is another screen.
    await page.getByRole("tab", { name: "Calendar", exact: true }).click();
    await expect(bulb(page)).toHaveAttribute("aria-pressed", "false");
    await expect(markers(page)).toHaveCount(0);

    // Back on the board the light is still on, and stays on after a reload.
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    await expect(bulb(page)).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(markers(page).first()).toBeVisible();
    await expect(card(page)).toHaveCount(0);

    await bulb(page).click();
    await expect(markers(page)).toHaveCount(0);
  });

  test("opens from the keyboard", async ({ page, seed }) => {
    await page.goto(projectPath(seed.projects.web.id, "backlog"));
    await expect(bulb(page)).toBeVisible();
    await page.keyboard.press("v");
    await page.keyboard.press("h");
    await expect(card(page)).toBeVisible();
    await expect(
      card(page).getByRole("button", { name: "Next" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
  });

  test("fits a phone, above the tab bar", async ({ page, seed }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(projectPath(seed.projects.web.id, "board"));
    // On a tight bar the unlit bulb waits in More.
    const more = page.locator('[data-slot="top-bar-more"]');
    await expect(bulb(page).or(more).first()).toBeVisible();
    if (!(await bulb(page).isVisible())) {
      await more.click();
      await page
        .getByRole("menuitem", { name: "Show hints for this screen" })
        .click();
    } else {
      await bulb(page).click();
    }
    await expect(card(page)).toBeVisible();
    await expect(bulb(page)).toHaveAttribute("aria-pressed", "true");
    const [at, tabBar] = [
      await card(page).boundingBox(),
      await page.locator('[data-slot="mobile-tab-bar"]').boundingBox(),
    ];
    if (!at || !tabBar) throw new Error("nothing to measure");
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(390);
    expect(overlap(at, tabBar)).toBe(false);
  });
});

test.describe("on a module nobody has set up", () => {
  let world: World;
  test.beforeAll(async () => {
    world = await createWorld("Hints");
    await world
      .as("owner")
      .put(`/api/workspace/${world.workspace.id}/apps/quality`, {
        data: { enabled: true },
      });
  });
  test.afterAll(() => world.dispose());

  const open = async (page: Page, role: "owner" | "viewer") => {
    const { cookies } = await world.as(role).storageState();
    await page.context().addCookies(cookies);
    await page.goto(`/dashboard/workspace/${world.workspace.id}/quality`);
    await expect(bulb(page)).toBeVisible();
  };

  test("leads an admin to the first steps", async ({ page }) => {
    await open(page, "owner");
    await expect(page.getByText("Nothing is set up here yet.")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Load sample data" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "See the first steps" }).click();
    await expect(
      page.getByRole("heading", { name: "Welcome to Quality" }),
    ).toBeVisible();
    await expect(bulb(page)).toHaveAttribute("aria-pressed", "true");

    // Each tab has a bulb of its own.
    await page.getByRole("tab", { name: "Gauges" }).click();
    await expect(bulb(page)).toHaveAttribute("aria-pressed", "false");
  });

  test("keeps quiet for a viewer until the bulb is lit", async ({ page }) => {
    await open(page, "viewer");
    await expect(page.getByText("Nothing is set up here yet.")).toHaveCount(0);
    await bulb(page).click();
    await expect(
      page.getByRole("heading", { name: "Welcome to Quality" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Load sample data" }),
    ).toHaveCount(0);
  });
});
