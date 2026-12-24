import type { Page } from "@playwright/test";
import { test } from "../../../fixtures";
import {
  boardPath,
  createProjectViaApi,
  createTaskViaApi,
  expect,
  newUserWithWorkspace,
  taskPath,
  workspacePath,
} from "./_support";

// Two fingers up and down on a touchpad scroll the pane under the pointer and
// nothing else: the rail, the side panel, the top bar, the tabs and the filter
// bar keep their exact place, at a pane's middle and past its edges, and the
// boxes around the panes cannot be scrolled at all.

test.describe.configure({ timeout: 180_000 });
test.use({ navigationTimeout: 60_000 });

const CHROME = [
  "app-rail",
  "context-panel",
  "top-bar",
  "view-tabs",
  "filter-bar",
  "mobile-tab-bar",
]
  .map((slot) => `[data-slot=${slot}]`)
  .join(",");

/** Where each part of the frame is, and how far any box around it scrolled. */
function frame(page: Page) {
  return page.evaluate((selector) => {
    const parts = [...document.querySelectorAll(selector)].filter(
      // Tabs inside a page's own content (a record, a widget) scroll with it.
      (part) => !part.closest(".overflow-y-auto, .overflow-auto"),
    );
    const around = new Set<Element>();
    for (const part of parts) {
      for (let box = part.parentElement; box; box = box.parentElement) {
        around.add(box);
      }
    }
    return {
      parts: parts.map((part) => {
        const { x, y, width, height } = part.getBoundingClientRect();
        return [part.getAttribute("data-slot"), x, y, width, height].join(" ");
      }),
      scrolled: [...around]
        .filter((box) => box.scrollTop !== 0 || box.scrollLeft !== 0)
        .map((box) => box.className),
    };
  }, CHROME);
}

/** Many quick, uneven deltas, as a touchpad sends them. */
async function swipe(page: Page, deltaY: number) {
  for (let step = 0; step < 12; step += 1) await page.mouse.wheel(0, deltaY);
  await page.waitForTimeout(150);
}

async function expectSteady(page: Page) {
  const before = await frame(page);
  expect(before.parts.length).toBeGreaterThan(1);
  expect(before.scrolled).toEqual([]);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  for (const [x, y] of [
    [width * 0.6, height * 0.6],
    [width * 0.6, 24],
    [width * 0.4, 70],
    [Math.min(160, width / 3), height * 0.5],
  ] as const) {
    await page.mouse.move(x, y);
    // Past the bottom edge, then past the top one.
    for (const delta of [93, -93]) {
      await swipe(page, delta);
      expect(await frame(page)).toEqual(before);
    }
  }

  // Focus and scrollIntoView move a hidden box, never a clipped one.
  const loose = await page.evaluate((selector) => {
    const found: string[] = [];
    for (const part of document.querySelectorAll(selector)) {
      for (let box: Element | null = part; box; box = box.parentElement) {
        if (box.matches(".overflow-y-auto, .overflow-auto")) break;
        const { scrollTop } = box;
        box.scrollTop = scrollTop + 200;
        if (box.scrollTop !== scrollTop) found.push(box.outerHTML.slice(0, 90));
        box.scrollTop = scrollTop;
      }
    }
    return [...new Set(found)];
  }, CHROME);
  expect(loose).toEqual([]);
}

test("only the content moves when two fingers scroll", async ({ pageAs }) => {
  const { page, workspace } = await newUserWithWorkspace(pageAs);
  const project = await createProjectViaApi(page.request, workspace.id);
  const tasks = await Promise.all(
    Array.from({ length: 24 }, (_, index) =>
      createTaskViaApi(page.request, project.id, {
        title: `Steady task ${index + 1}`,
      }),
    ),
  );

  const board = boardPath(workspace.id, project.id);
  const screens = [
    board,
    board.replace(/board$/, "backlog"),
    taskPath(workspace.id, project.id, tasks[0]?.id ?? ""),
    `${workspacePath(workspace.id)}/my-work`,
    "/dashboard/settings/account/preferences",
  ];
  for (const path of screens) {
    await page.goto(path);
    await expect(page.locator("[data-slot=top-bar]").first()).toBeVisible();
    await page.waitForLoadState("networkidle").catch(() => {});
    for (const width of [1440, 820, 390]) {
      await test.step(`${path} at ${width}px`, async () => {
        await page.setViewportSize({ width, height: 700 });
        await page.waitForTimeout(400);
        await expectSteady(page);
      });
    }
  }

  // The panes still scroll, and stop dead at their edges instead of bouncing.
  await page.goto(screens[4] ?? "");
  const canvas = page.locator("[data-slot=settings-canvas]");
  await expect(canvas).toHaveCSS("overscroll-behavior-y", "none");
  await canvas.hover({ position: { x: 100, y: 200 } });
  await swipe(page, 93);
  await expect
    .poll(() => canvas.evaluate((pane) => pane.scrollTop))
    .toBeGreaterThan(0);
});

test("a tall dialog keeps its header and buttons on a short phone", async ({
  pageAs,
}) => {
  const { page } = await newUserWithWorkspace(pageAs);
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto("/dashboard/settings/workspace/labels");
  await page.getByRole("button", { name: "Create label" }).click();
  const footer = page.getByRole("dialog").locator("[data-slot=dialog-footer]");
  await expect(footer).toBeInViewport({ ratio: 1 });
});

test("the landing scrolls in its own pane, never the document", async ({
  pageAs,
}) => {
  const page = await pageAs("anonymous");
  await page.goto("/");
  // The product demos render headings of their own; the hero comes first.
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  const moved = await page.evaluate(() => {
    const { documentElement: root } = document;
    root.scrollTop = 500;
    return { top: root.scrollTop, spare: root.scrollHeight - innerHeight };
  });
  expect(moved).toEqual({ top: 0, spare: 0 });
});

test("a long public page scrolls inside the window", async ({ pageAs }) => {
  const page = await pageAs("anonymous");
  await page.setViewportSize({ width: 390, height: 300 });
  await page.goto("/request-form/not-a-real-form");
  const pane = page.locator("#root main").locator("..");
  await expect(pane).toHaveCSS("overflow-y", "auto");
  await expect
    .poll(() =>
      pane.evaluate((element) => {
        element.scrollTop = 9999;
        return (
          element.scrollHeight - element.clientHeight - element.scrollTop < 2
        );
      }),
    )
    .toBe(true);
});
