/**
 * Screenshots for the wallboards guide (apps/docs/core/functional/wallboards)
 * and the floor layout section of personalize-your-workspace.
 *
 * LOCAL DEVELOPMENT ONLY. ensureWallboards() creates, the first time, a
 * "Line 2 maintenance" project in Studio North from the Maintenance requests
 * and planned maintenance template (with its example tasks) and two
 * wallboards on it, and resets their tiles on every run. Each run makes new
 * screen links (the token is shown only once), so screens opened earlier stop
 * working; that is fine for a disposable instance.
 *
 * The wallboard screen puts its own theme on <html>, so the dark screen
 * removes the root's `dark` class before the shot (capture.mjs refuses dark
 * pages). The screen's <main> keeps its own `dark` class, so what it shows
 * stays the dark theme.
 */

process.env.PRESS_API_URL ??= "http://127.0.0.1:1337";
process.env.PRESS_CLIENT_URL ??= "http://localhost:5173";
const { DEMO_USERS, DEMO_WORKSPACE, signIn } = await import(
  "../../press/seed-demo.mjs"
);

const PROJECT = { name: "Line 2 maintenance", slug: "LN2", icon: "Wrench" };
const SHIFT_BOARD = "Line 2 shift board";
const CALENDAR_BOARD = "Maintenance calendar";
const DIALOG = { selector: "[role=dialog]", pad: 0 };

let demo;

/** The Line 2 project, its views and columns, and both wallboards. */
async function ensureWallboards() {
  if (demo) return demo;
  const press = await signIn(DEMO_USERS.press);
  const workspace = (await press.get("/auth/organization/list")).find(
    (w) => w.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  await press.call("POST", "/auth/organization/set-active", {
    organizationId: workspace.id,
  });
  const projects = await press.get("/project", { workspaceId: workspace.id });
  let project = projects.find((p) => p.name === PROJECT.name);
  if (!project) {
    project = await press.call("POST", "/project", {
      ...PROJECT,
      workspaceId: workspace.id,
      template: { id: "maintenance", sampleData: true },
    });
  }
  // Two open jobs past their due date, so the Overdue tasks tile has a count.
  const board = await press.get(`/task/tasks/${project.id}`);
  const columns = (board.data ?? board).columns ?? [];
  const tasks = columns.flatMap((column) => column.tasks ?? []);
  const byTitle = (title) => tasks.find((task) => task.title === title);
  const daysAgo = (days) =>
    new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  for (const [title, days] of [
    ["Dock door 12 doesn't close fully", 2],
    ["Forklift 07 brakes feel soft", 1],
  ]) {
    const task = byTitle(title);
    if (task) {
      await press.call("PUT", `/task/due-date/${task.id}`, {
        dueDate: daysAgo(days),
      });
    }
  }
  const floorTask = byTitle("Two lights out above aisle C") ?? tasks[0];
  const views = await press.get("/view", {
    workspaceId: workspace.id,
    projectId: project.id,
  });
  const view = (name) => {
    const found = views.find((v) => v.name === name);
    if (!found) throw new Error(`The template has no view "${name}"`);
    return found.id;
  };

  const specs = [
    {
      name: SHIFT_BOARD,
      theme: "dark",
      showClock: true,
      slides: [
        { source: "board", dwellSeconds: 30 },
        { source: "view", viewId: view("Line down now"), dwellSeconds: 45 },
      ],
      tiles: [
        {
          label: "Units today",
          kind: "manual",
          value: 120,
          unit: "pcs",
          target: 150,
          goodWhen: "above",
          warnAt: 130,
          alertAt: 100,
        },
        {
          label: "Scrap",
          kind: "manual",
          value: 4,
          unit: "pcs",
          goodWhen: "below",
          warnAt: 8,
          alertAt: 12,
        },
        {
          label: "Overdue tasks",
          kind: "overdue",
          goodWhen: "below",
          warnAt: 1,
          alertAt: 2,
        },
        { label: "Safety days", kind: "manual", value: 128, unit: "days" },
      ],
    },
    {
      name: CALENDAR_BOARD,
      theme: "light",
      showClock: true,
      slides: [
        {
          source: "view",
          viewId: view("Planned maintenance"),
          dwellSeconds: 60,
        },
      ],
      tiles: [],
    },
  ];

  const existing = await press.get(`/wallboard/project/${project.id}`);
  const boards = {};
  for (const spec of specs) {
    let board = existing.find((b) => b.name === spec.name);
    if (board) {
      // Tiles are replaced as a whole, so their values are the same each run.
      board = await press.call("PATCH", `/wallboard/${board.id}`, spec);
    } else {
      board = await press.call("POST", `/wallboard/project/${project.id}`, {
        ...spec,
      });
    }
    board = board.wallboard ?? board;
    const link = await press.call("POST", `/wallboard/${board.id}/link`, {});
    boards[spec.name] = { id: board.id, path: link.path };
  }
  demo = { workspaceId: workspace.id, project, boards, floorTask };
  return demo;
}

const settingsUrl = () =>
  `/dashboard/settings/projects/${demo.project.id}/wallboards`;

/** Waits for the screen's slide (not just its header) to be drawn. */
async function screenReady(page) {
  await page
    .getByTestId("wallboard-screen")
    .waitFor({ state: "visible", timeout: 60_000 });
  await page
    .getByText("Loading…", { exact: true })
    .waitFor({ state: "hidden", timeout: 60_000 })
    .catch(() => {});
}

const shots = [
  // ------------------------------------------------------------- screens
  {
    name: "wallboard/screen-board-dark",
    before: async () => {
      await ensureWallboards();
    },
    url: () => demo.boards[SHIFT_BOARD].path,
    ready: SHIFT_BOARD,
    viewport: { width: 1600, height: 900 },
    prepare: async (page) => {
      await screenReady(page);
      await page.evaluate(() =>
        document.documentElement.classList.remove("dark"),
      );
    },
  },
  {
    name: "wallboard/screen-tiles",
    before: async () => {
      await ensureWallboards();
    },
    url: () => demo.boards[SHIFT_BOARD].path,
    ready: "Units today",
    viewport: { width: 1600, height: 900 },
    prepare: async (page) => {
      await screenReady(page);
      // The tiles on the light theme read better in a docs page.
      await page.evaluate(() => {
        document.documentElement.classList.remove("dark");
        document
          .querySelector("[data-testid=wallboard-screen]")
          ?.classList.remove("dark");
      });
    },
    clip: { selector: "[data-testid=wallboard-screen] > ul", pad: 12 },
  },
  {
    name: "wallboard/screen-calendar-light",
    before: async () => {
      await ensureWallboards();
    },
    url: () => demo.boards[CALENDAR_BOARD].path,
    ready: CALENDAR_BOARD,
    viewport: { width: 1600, height: 900 },
    prepare: screenReady,
  },
  {
    name: "wallboard/screen-offline",
    before: async () => {
      await ensureWallboards();
    },
    url: () => demo.boards[CALENDAR_BOARD].path,
    ready: CALENDAR_BOARD,
    viewport: { width: 1600, height: 900 },
    prepare: async (page) => {
      await screenReady(page);
      await page.context().setOffline(true);
      await page
        .getByRole("status")
        .filter({ hasText: "Offline" })
        .waitFor({ state: "visible", timeout: 30_000 });
    },
    clip: { x: 800, y: 0, width: 800, height: 108 },
  },

  // ------------------------------------------------------------ settings
  {
    name: "wallboard/settings-list",
    before: async () => {
      await ensureWallboards();
    },
    url: settingsUrl,
    ready: SHIFT_BOARD,
    clip: { x: 0, y: 0, width: 1440, height: 560 },
  },
  {
    name: "wallboard/editor-dialog",
    before: async () => {
      await ensureWallboards();
    },
    url: settingsUrl,
    ready: SHIFT_BOARD,
    // The dialog scrolls inside 90% of the window; a tall window shows the
    // whole form in one picture.
    viewport: { width: 1440, height: 1700 },
    prepare: async (page) => {
      await page.getByRole("button", { name: "New wallboard" }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor({ state: "visible" });
      await dialog.getByLabel("Name", { exact: true }).fill(SHIFT_BOARD);
      await dialog.getByRole("button", { name: "Add slide" }).click();
      await dialog.getByLabel("Slide 2 shows").click();
      await page.getByRole("option", { name: "Line down now" }).click();
      await dialog.getByLabel("Seconds on screen").nth(1).fill("45");
      await dialog.getByRole("button", { name: "Add tile" }).click();
      await dialog.getByRole("button", { name: "Add tile" }).click();
      const field = (label, index) =>
        dialog.getByLabel(label, { exact: true }).nth(index);
      await field("Label", 0).fill("Units today");
      await field("Current value", 0).fill("120");
      await field("Unit", 0).fill("pcs");
      await field("Target", 0).fill("150");
      await field("Watch at", 0).fill("130");
      await field("Act at", 0).fill("100");
      await field("Label", 1).fill("Overdue tasks");
      await field("Value", 1).click();
      await page.getByRole("option", { name: "Overdue tasks" }).click();
      await field("Good when the value is", 1).click();
      await page.getByRole("option", { name: "Low" }).click();
      await field("Watch at", 1).fill("1");
      await field("Act at", 1).fill("3");
    },
    clip: DIALOG,
  },
  {
    name: "wallboard/link-dialog",
    before: async () => {
      await ensureWallboards();
    },
    url: settingsUrl,
    ready: CALENDAR_BOARD,
    prepare: async (page) => {
      const row = page
        .getByRole("listitem")
        .filter({ hasText: CALENDAR_BOARD })
        .first();
      await row.getByRole("button", { name: "New screen link" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Make new link" })
        .click();
      const dialog = page.getByRole("dialog", { name: "Screen link" });
      await dialog.waitFor({ state: "visible", timeout: 30_000 });
      // Show the address a real instance would have, not this dev port, and
      // drop the selection the dialog makes for copying.
      await dialog.locator("input").evaluate((input) => {
        const path = new URL(input.value).pathname;
        input.value = `https://margaya.example.com${path}`;
        input.setSelectionRange(0, 0);
        input.scrollLeft = 0;
      });
    },
    clip: { selector: "[role=dialog]", pad: 0 },
  },

  // ------------------------------------------------------- floor layout
  {
    name: "account/floor-layout-switches",
    url: "/dashboard/settings/account/preferences",
    ready: "Use floor layout on this device",
    prepare: async (page) => {
      // Keep only the two floor layout rows of their settings card.
      await page.evaluate(() => {
        const a = document.getElementById("preference-floor-layout");
        const b = document.getElementById("preference-floor-layout-device");
        if (!a || !b) throw new Error("floor layout switches not found");
        let row = a;
        while (row.parentElement && !row.parentElement.contains(b)) {
          row = row.parentElement;
        }
        const card = row.parentElement;
        for (const child of card.children) {
          if (!child.contains(a) && !child.contains(b)) {
            child.style.display = "none";
          }
        }
        card.setAttribute("data-shot", "floor-layout");
        card.scrollIntoView({ block: "center" });
      });
    },
    clip: { selector: "[data-shot=floor-layout]", pad: 8 },
  },
  {
    name: "account/floor-layout-task",
    before: async (page) => {
      await ensureWallboards();
      // The device switch, as on a shared tablet; the account stays as it is.
      await page.addInitScript(() => {
        localStorage.setItem(
          "device-density",
          JSON.stringify({ state: { floor: true }, version: 0 }),
        );
      });
    },
    url: () =>
      `/dashboard/workspace/${demo.workspaceId}/project/${demo.project.id}/task/${demo.floorTask.id}`,
    ready: "Add photo",
    // The large buttons come after the properties.
    prepare: async (page) => {
      await page
        .getByText("Add photo")
        .first()
        .evaluate((element) => element.scrollIntoView({ block: "end" }));
      await page.mouse.move(500, 600);
      await page.mouse.wheel(0, 40);
    },
    viewport: { width: 820, height: 1180 },
  },
];

// Docs screenshots are light mode only (the dark wallboard is the screen's
// own theme, not the app's).
export default shots.map((shot) => ({ themes: ["light"], ...shot }));
