/**
 * Screenshots for the data and account docs (apps/docs/core/functional):
 * imports, exports, archives, trash, audit log, webhooks and the account
 * settings pages.
 *
 * LOCAL DEVELOPMENT ONLY. Besides the Studio North seed, these screens need
 * archived and deleted work, webhooks with deliveries, an export and API keys.
 * ensureDataDemo() creates them through the public API the first time and
 * reuses them afterwards. Import previews read small sample files built
 * below; only the CSV result shot really imports, into a throwaway project
 * of the owner account's own workspace, never into Studio North. The quiet
 * hours shot turns quiet hours on for the press account until the next shot,
 * and the calendar shots keep one "My tasks" calendar link for it. The
 * connected apps shot approves two fictional OAuth apps for it once, through
 * the real consent flow.
 */

import { createHash, randomBytes } from "node:crypto";

process.env.PRESS_API_URL ??= "http://127.0.0.1:1337";
process.env.PRESS_CLIENT_URL ??= "http://localhost:5173";
const { API_URL, CLIENT_URL, DEMO_USERS, DEMO_WORKSPACE, signIn } =
  await import("../../press/seed-demo.mjs");

const OWNER = { email: "owner@margaya.test", password: "Margaya-Owner-2026!" };
const DEMO_PASSWORD = "Margaya-Press-Demo-2026!";
const SANDBOX = { name: "Docs import sandbox", slug: "DIS" };

const ARCHIVED_TASKS = {
  web: [
    "Retire the legacy pricing PDF",
    "Remove the 2025 holiday banner",
    "Clean up old A/B test variants",
  ],
  mobile: ["Drop the iOS 15 support notes"],
};
const ARCHIVED_PROJECT = {
  name: "Brand refresh 2024",
  slug: "BRF",
  icon: "Palette",
  tasks: ["Final logo files", "Brand book PDF", "Social media kit"],
};
const TRASHED_PROJECT = {
  name: "Spring campaign 2025",
  slug: "SPC",
  icon: "Megaphone",
  tasks: ["Landing page copy", "Paid social budget", "Launch email"],
};
const TRASHED_TASKS = [
  ["Old footer link audit", []],
  ["Cookie banner copy", ["Draft the consent text", "Review with legal"]],
];
const TRASHED_PAGE = "Old launch checklist";
const TRASHED_BOARD = "Old homepage sketch";
const WEBHOOKS = [
  {
    name: "Release notifier",
    url: "https://203.0.113.24/hooks/margaya-release",
    events: ["task.created", "task.status_changed", "cycle.*"],
  },
  {
    name: "Support desk sync",
    url: "https://203.0.113.25/hooks/margaya-support",
    events: ["comment.created", "intake.*"],
  },
];
const API_KEYS = [
  {
    name: "CI pipeline",
    expiresIn: 90 * 24 * 3600,
    access: "custom",
    areas: { task: "write", project: "read" },
    projects: ["web"],
  },
  { name: "Weekly report", expiresIn: null, access: "read" },
];

async function listTasks(session, projectId) {
  const board = await session.get(`/task/tasks/${projectId}`, {
    limit: 100,
    page: 1,
  });
  return [
    ...board.data.columns.flatMap((c) => c.tasks),
    ...board.data.plannedTasks,
    ...board.data.archivedTasks,
  ];
}

const asList = (body, key) =>
  Array.isArray(body) ? body : (body?.[key] ?? body?.items ?? []);

async function ensureDataDemo() {
  const press = await signIn(DEMO_USERS.press);
  const workspace = (await press.get("/auth/organization/list")).find(
    (w) => w.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const workspaceId = workspace.id;
  await press.call("POST", "/auth/organization/set-active", {
    organizationId: workspaceId,
  });
  const projects = await press.get("/project", {
    workspaceId,
    includeArchived: "true",
  });
  const bySlug = (slug) =>
    projects.find((p) => p.slug.toLowerCase() === slug.toLowerCase());
  const web = bySlug("WEB");
  const mobile = bySlug("MOB");

  // Archived tasks, created for this purpose so no board shot loses a task.
  for (const [key, titles] of Object.entries(ARCHIVED_TASKS)) {
    const project = key === "web" ? web : mobile;
    const existing = await listTasks(press, project.id);
    for (const title of titles) {
      let task = existing.find((t) => t.title === title);
      task ??= await press.call("POST", `/task/${project.id}`, {
        title,
        description: "",
        priority: "low",
        status: "done",
        assigneeIds: [],
      });
      if (!task.archivedAt && !task.isArchived) {
        await press.request("POST", `/task/archive/${task.id}`);
      }
    }
  }

  // An archived project.
  let archivedProject = bySlug(ARCHIVED_PROJECT.slug);
  if (!archivedProject) {
    archivedProject = await press.call("POST", "/project", {
      name: ARCHIVED_PROJECT.name,
      workspaceId,
      icon: ARCHIVED_PROJECT.icon,
      slug: ARCHIVED_PROJECT.slug,
    });
    for (const title of ARCHIVED_PROJECT.tasks) {
      await press.call("POST", `/task/${archivedProject.id}`, {
        title,
        description: "",
        priority: "medium",
        status: "done",
        assigneeIds: [],
      });
    }
  }
  if (!archivedProject.archivedAt) {
    await press.call("PUT", `/project/${archivedProject.id}/archive`);
  }

  // Deleted tasks (one with sub-tasks) in Website relaunch's trash.
  const trashed = asList(
    await press.get(`/trash/project/${web.id}/tasks`),
    "items",
  );
  for (const [title, subtasks] of TRASHED_TASKS) {
    if (trashed.some((t) => t.title === title)) continue;
    const task = await press.call("POST", `/task/${web.id}`, {
      title,
      description: "",
      priority: "low",
      status: "to-do",
      assigneeIds: [],
    });
    for (const sub of subtasks) {
      await press.call("POST", `/task/${web.id}`, {
        title: sub,
        description: "",
        priority: "low",
        status: "to-do",
        assigneeIds: [],
        parentId: task.id,
      });
    }
    await press.call("DELETE", `/task/${task.id}`);
  }

  // A deleted page in the same trash. Pages are archived before they're deleted.
  const trashedPages = asList(
    await press.get(`/trash/project/${web.id}/pages`),
    "items",
  );
  if (!trashedPages.some((p) => p.title === TRASHED_PAGE)) {
    const oldPage = await press.call("POST", `/page/project/${web.id}`, {
      title: TRASHED_PAGE,
    });
    await press.call("POST", `/page/${oldPage.id}/archive`);
    await press.call("DELETE", `/page/${oldPage.id}`);
  }

  // And a deleted whiteboard, which is archived first too.
  const trashedBoards = asList(
    await press.get(`/trash/project/${web.id}/whiteboards`),
    "items",
  );
  if (!trashedBoards.some((b) => b.title === TRASHED_BOARD)) {
    const oldBoard = await press.call("POST", "/whiteboard", {
      projectId: web.id,
      title: TRASHED_BOARD,
    });
    await press.call("POST", `/whiteboard/${oldBoard.id}/archive`);
    await press.call("DELETE", `/whiteboard/${oldBoard.id}`);
  }

  // A deleted project in the workspace trash.
  const trashedProjects = asList(
    await press.get("/trash/projects", { workspaceId }),
    "items",
  );
  if (!trashedProjects.some((p) => p.name === TRASHED_PROJECT.name)) {
    const project = await press.call("POST", "/project", {
      name: TRASHED_PROJECT.name,
      workspaceId,
      icon: TRASHED_PROJECT.icon,
      slug: TRASHED_PROJECT.slug,
    });
    for (const title of TRASHED_PROJECT.tasks) {
      await press.call("POST", `/task/${project.id}`, {
        title,
        description: "",
        priority: "medium",
        status: "to-do",
        assigneeIds: [],
      });
    }
    await press.call("DELETE", `/project/${project.id}`);
  }

  // Webhooks, each with a test delivery in its log.
  const hooks = asList(await press.get("/webhook", { workspaceId }), "items");
  const webhookIds = {};
  for (const spec of WEBHOOKS) {
    let hook = hooks.find((h) => h.name === spec.name);
    if (!hook) {
      const created = await press.request("POST", "/webhook", {
        workspaceId,
        ...spec,
      });
      if (!created.ok) {
        // The addresses are documentation ones, which an API without
        // MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS refuses. Only the
        // webhook shots need them.
        console.log(`  webhook "${spec.name}" skipped: ${created.text}`);
        continue;
      }
      hook = created.data.webhook ?? created.data;
      await press.request("POST", `/webhook/${hook.id}/test`);
    }
    webhookIds[spec.name] = hook.id;
  }

  // Two finished exports for the history table.
  const exports = asList(
    await press.get("/task-export", { workspaceId }),
    "items",
  );
  if (exports.length === 0) {
    await press.call("POST", "/task-export", { workspaceId, format: "csv" });
    await press.call("POST", "/task-export", {
      workspaceId,
      format: "xlsx",
      projectIds: [web.id],
    });
  }

  // API keys with different scopes; the read-only one has a few requests.
  const keys = asList(await press.get("/api-key"), "keys");
  for (const spec of API_KEYS) {
    if (keys.some((k) => k.name === spec.name)) continue;
    const { projects: scoped, ...body } = spec;
    const created = await press.call("POST", "/api-key", {
      ...body,
      ...(scoped ? { projectIds: scoped.map((k) => bySlug(k).id) } : {}),
    });
    if (spec.access === "read" && created.key) {
      for (const path of [
        `/project?workspaceId=${workspaceId}`,
        `/task/tasks/${web.id}?limit=50&page=1`,
        `/analytics/workspace/${workspaceId}`,
      ]) {
        await fetch(new URL(`/api${path}`, API_URL), {
          headers: { "x-api-key": created.key },
        }).catch(() => {});
      }
    }
  }

  return {
    workspaceId,
    webId: web.id,
    archivedProjectId: archivedProject.id,
    webhookIds,
  };
}

/** The owner account's throwaway project for the CSV result shot. */
async function ensureSandbox() {
  const cookies = new Map();
  const call = async (method, path, body) => {
    const response = await fetch(new URL(`/api${path}`, API_URL), {
      method,
      headers: {
        Origin: CLIENT_URL,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(cookies.size
          ? { Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") }
          : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} -> ${response.status}: ${text}`);
    }
    return text ? JSON.parse(text) : null;
  };
  await call("POST", "/auth/sign-in/email", OWNER);
  const session = await call("GET", "/auth/get-session");
  const workspaceId =
    session?.session?.activeOrganizationId ??
    (await call("GET", "/auth/organization/list"))[0]?.id;
  const projects = await call("GET", `/project?workspaceId=${workspaceId}`);
  const sandbox =
    projects.find((p) => p.slug === SANDBOX.slug) ??
    (await call("POST", "/project", {
      name: SANDBOX.name,
      workspaceId,
      icon: "Upload",
      slug: SANDBOX.slug,
    }));
  return { id: sandbox.id };
}

export const demo = await ensureDataDemo();
const sandbox = await ensureSandbox();

/**
 * The fictional endpoints never answer, so after a while every delivery of
 * the seeded work is a timeout. The list shows a usual mix instead: the
 * newest one is tried again, the test failed and the rest arrived.
 */
async function someDeliveries(page) {
  await page.route(
    (url) => /^\/api\/webhook\/[^/]+\/deliveries$/.test(url.pathname),
    async (route) => {
      const response = await route.fetch({
        url: `${route.request().url().split("?")[0]}?limit=100`,
      });
      const { items } = await response.json();
      const events = items.filter((item) => item.event !== "webhook.ping");
      const ping = items.find((item) => item.event === "webhook.ping") ?? {
        ...events[0],
        event: "webhook.ping",
        summary: "webhook.ping",
        status: "failed",
        trigger: "test",
        attemptCount: 1,
        maxAttempts: 1,
      };
      const arrived = (item, index) => ({
        ...item,
        status: "succeeded",
        attemptCount: 1,
        nextAttemptAt: null,
        responseStatus: 200,
        error: null,
        durationMs: 84 + ((index * 37) % 120),
        completedAt: item.createdAt,
      });
      const [first, ...others] = events.slice(0, 7);
      await route.fulfill({
        response,
        json: {
          items: [first, ...others.map(arrived), ping],
          nextCursor: null,
        },
      });
    },
  );
}

// ---------------------------------------------------------------------------
// Sample import files (fictional Studio North work).

const csv = (rows) =>
  `${rows
    .map((row) =>
      row
        .map((cell) =>
          /[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell,
        )
        .join(","),
    )
    .join("\n")}\n`;

const CSV_SAMPLE = csv([
  ["Title", "Description", "Status", "Priority", "Assignee", "Labels", "Due"],
  [
    "Write the launch blog post",
    "Draft, review with Priya, publish on launch day.",
    "To Do",
    "high",
    "priya.raman@margaya.test",
    "Docs",
    "2026-11-03",
  ],
  [
    "Compress hero images",
    "",
    "In Progress",
    "medium",
    "jonas.weber@margaya.test",
    "Frontend",
    "2026-10-29",
  ],
  [
    "Add pricing FAQ schema markup",
    "",
    "Ready for QA",
    "low",
    "theo.okafor@margaya.test",
    "Frontend, SEO",
    "",
  ],
  [
    "Set up redirect map for old blog URLs",
    "",
    "Backlog",
    "medium",
    "Marta Klein",
    "Backend",
    "2026-11-10",
  ],
  [
    "Record the product walkthrough video",
    "",
    "To Do",
    "high",
    "sofia.duarte@margaya.test",
    "Design",
    "2026-11-05",
  ],
  ["", "Row without a title", "", "", "", "", ""],
]);

const JIRA_SAMPLE = csv([
  [
    "Summary",
    "Issue key",
    "Issue id",
    "Issue Type",
    "Status",
    "Status Category",
    "Priority",
    "Assignee",
    "Reporter",
    "Created",
    "Updated",
    "Due date",
    "Labels",
    "Sprint",
    "Component/s",
    "Parent id",
    "Outward issue link (Blocks)",
    "Comment",
    "Description",
  ],
  [
    "Checkout fails on Safari 17",
    "SN-101",
    "10101",
    "Bug",
    "In Progress",
    "In Progress",
    "Highest",
    "Jonas Weber",
    "Priya Raman",
    "02/Oct/26 9:15 AM",
    "14/Oct/26 4:40 PM",
    "24/Oct/26",
    "checkout",
    "Sprint 21",
    "Web",
    "",
    "SN-104",
    "03/Oct/26 10:02 AM;Priya Raman;Reproduced on two Macs.",
    "h3. Steps\n# Add a plan to the cart\n# Pay with Apple Pay",
  ],
  [
    "Pricing page A/B test",
    "SN-102",
    "10102",
    "Story",
    "Selected for Development",
    "To Do",
    "Medium",
    "Sofia Duarte",
    "Elena Marsh",
    "05/Oct/26 11:20 AM",
    "12/Oct/26 2:10 PM",
    "",
    "growth",
    "Sprint 21",
    "Web",
    "",
    "",
    "",
    "Test the annual toggle against the current layout.",
  ],
  [
    "Write the test plan",
    "SN-103",
    "10103",
    "Sub-task",
    "Done",
    "Done",
    "Low",
    "Sofia Duarte",
    "Sofia Duarte",
    "06/Oct/26 9:00 AM",
    "09/Oct/26 3:30 PM",
    "",
    "",
    "Sprint 21",
    "",
    "10102",
    "",
    "",
    "",
  ],
  [
    "Update payment provider SDK",
    "SN-104",
    "10104",
    "Task",
    "Code Review",
    "In Progress",
    "High",
    "Marta Klein",
    "Jonas Weber",
    "07/Oct/26 1:45 PM",
    "15/Oct/26 10:05 AM",
    "",
    "payments",
    "Sprint 22",
    "API",
    "",
    "",
    "",
    "",
  ],
  [
    "Customer stories carousel",
    "SN-105",
    "10105",
    "Story",
    "Backlog",
    "To Do",
    "Medium",
    "",
    "Elena Marsh",
    "08/Oct/26 4:00 PM",
    "08/Oct/26 4:00 PM",
    "",
    "content",
    "",
    "Web",
    "",
    "",
    "",
    "",
  ],
]);

const TRELLO_SAMPLE = JSON.stringify({
  id: "64f1a2b3c4d5e6f708091a2b",
  name: "Studio North content",
  lists: [
    { id: "l1", name: "Ideas", closed: false, pos: 1 },
    { id: "l2", name: "Writing", closed: false, pos: 2 },
    { id: "l3", name: "Ready to publish", closed: false, pos: 3 },
    { id: "l4", name: "Published", closed: false, pos: 4 },
  ],
  labels: [
    { id: "b1", name: "Blog", color: "blue" },
    { id: "b2", name: "", color: "green" },
  ],
  members: [
    { id: "m1", fullName: "Priya Raman", username: "priya" },
    { id: "m2", fullName: "Sofia Duarte", username: "sofia" },
    { id: "m3", fullName: "Lena Fischer", username: "lena" },
  ],
  cards: [
    ["c1", "How we plan a website relaunch", "l2", ["m1"], ["b1"]],
    ["c2", "Customer story: Harbour Retail", "l1", ["m3"], ["b1", "b2"]],
    ["c3", "Release notes for October", "l3", ["m2"], []],
    ["c4", "Five tips for faster boards", "l4", ["m1"], ["b1"]],
    ["c5", "Behind the scenes: our design system", "l1", [], ["b2"]],
  ].map(([id, name, idList, idMembers, idLabels], index) => ({
    id: `6501a2b3c4d5e6f70809${String(index).padStart(4, "0")}`,
    shortLink: `Sn${id}xQ7`,
    name,
    desc: "",
    idList,
    idMembers,
    idLabels,
    closed: false,
    due: index === 0 ? "2026-11-02T17:00:00.000Z" : null,
    start: null,
    dateLastActivity: "2026-10-14T09:30:00.000Z",
  })),
  checklists: [
    {
      id: "k1",
      idCard: "6501a2b3c4d5e6f708090000",
      name: "Outline",
      pos: 1,
      checkItems: [
        { name: "Intro", state: "complete", pos: 1 },
        { name: "Timeline", state: "incomplete", pos: 2 },
      ],
    },
  ],
  actions: [
    {
      id: "a1",
      type: "commentCard",
      date: "2026-10-12T10:00:00.000Z",
      data: {
        card: { id: "6501a2b3c4d5e6f708090000" },
        text: "Add the Sprint 14 numbers.",
      },
      memberCreator: { fullName: "Sofia Duarte" },
    },
  ],
});

const LINEAR_SAMPLE = csv([
  [
    "ID",
    "Title",
    "Description",
    "Status",
    "Priority",
    "Assignee",
    "Creator",
    "Labels",
    "Due Date",
    "Created",
    "Updated",
    "Parent issue",
    "Blocked by",
  ],
  [
    "ENG-41",
    "Rate limit the public search endpoint",
    "",
    "In Progress",
    "High",
    "jonas.weber@margaya.test",
    "priya.raman@margaya.test",
    "Backend",
    "2026-10-30",
    "2026-10-01T09:00:00.000Z",
    "2026-10-15T12:00:00.000Z",
    "",
    "",
  ],
  [
    "ENG-42",
    "Add request ids to API logs",
    "",
    "Todo",
    "Medium",
    "theo.okafor@margaya.test",
    "jonas.weber@margaya.test",
    "Backend",
    "",
    "2026-10-02T09:00:00.000Z",
    "2026-10-10T12:00:00.000Z",
    "ENG-41",
    "",
  ],
  [
    "ENG-43",
    "Document webhook signatures",
    "",
    "In Review",
    "Low",
    "priya.raman@margaya.test",
    "priya.raman@margaya.test",
    "Docs",
    "",
    "2026-10-03T09:00:00.000Z",
    "2026-10-12T12:00:00.000Z",
    "",
    "ENG-41",
  ],
  [
    "ENG-44",
    "Retire the v1 export endpoint",
    "",
    "Backlog",
    "No priority",
    "Ravi Patel",
    "theo.okafor@margaya.test",
    "",
    "",
    "2026-10-04T09:00:00.000Z",
    "2026-10-04T09:00:00.000Z",
    "",
    "",
  ],
  [
    "ENG-45",
    "Upgrade the database driver",
    "",
    "Done",
    "Medium",
    "jonas.weber@margaya.test",
    "jonas.weber@margaya.test",
    "Backend",
    "",
    "2026-09-20T09:00:00.000Z",
    "2026-10-08T12:00:00.000Z",
    "",
    "",
  ],
]);

const ASANA_SAMPLE = csv([
  [
    "Task ID",
    "Created At",
    "Completed At",
    "Last Modified",
    "Name",
    "Section/Column",
    "Assignee",
    "Assignee Email",
    "Start Date",
    "Due Date",
    "Tags",
    "Notes",
    "Parent task",
    "Blocked By (Dependencies)",
    "Priority",
  ],
  [
    "1205000000000001",
    "2026-10-01",
    "",
    "2026-10-14",
    "Plan the October newsletter",
    "Planning",
    "Sofia Duarte",
    "sofia.duarte@margaya.test",
    "",
    "2026-10-28",
    "Newsletter",
    "",
    "",
    "",
    "High",
  ],
  [
    "1205000000000002",
    "2026-10-02",
    "",
    "2026-10-13",
    "Pick the featured customer story",
    "Planning",
    "Priya Raman",
    "priya.raman@margaya.test",
    "",
    "",
    "",
    "",
    "1205000000000001",
    "",
    "Medium",
  ],
  [
    "1205000000000003",
    "2026-10-03",
    "",
    "2026-10-12",
    "Design the header image",
    "In design",
    "Lena Fischer",
    "",
    "2026-10-15",
    "2026-10-22",
    "Design",
    "",
    "",
    "1205000000000002",
    "Medium",
  ],
  [
    "1205000000000004",
    "2026-09-25",
    "2026-10-09",
    "2026-10-09",
    "Clean up the subscriber list",
    "In design",
    "Theo Okafor",
    "theo.okafor@margaya.test",
    "",
    "",
    "",
    "",
    "",
    "",
    "Low",
  ],
  [
    "1205000000000005",
    "2026-10-05",
    "",
    "2026-10-05",
    "Schedule the send",
    "",
    "",
    "",
    "",
    "2026-10-30",
    "",
    "",
    "",
    "",
    "",
  ],
]);

const file = (name, mimeType, content) => ({
  name,
  mimeType,
  buffer: Buffer.from(content, "utf8"),
});

/** A small Markdown and HTML export for the page import check. */
const PAGE_FILES = [
  file(
    "Launch plan.md",
    "text/markdown",
    "# Launch plan\n\nSee the [release checklist](Release checklist.html) and the [brand voice](Brand voice.md).\n\n## Milestones\n\n- Beta for newsletter readers\n- Public launch\n",
  ),
  file(
    "Brand voice.md",
    "text/markdown",
    "# Brand voice\n\nWarm, plain and short. We write for busy people.\n",
  ),
  file(
    "Release checklist.html",
    "text/html",
    "<h1>Release checklist</h1><ul><li>Freeze the copy</li><li>Check the redirects</li><li>Send the launch email</li></ul>",
  ),
];

// ---------------------------------------------------------------------------
// Helpers for prepare().

const DIALOG = "[role=dialog]";
const section = (title) => `section:has(h2:text-is("${title}"))`;

async function openImport(page) {
  await page.getByRole("button", { name: "Import tasks" }).click();
  await page.getByRole("dialog").waitFor();
}

async function pickFile(page, payload) {
  await page
    .locator(`${DIALOG} input[type=file]`)
    .last()
    .setInputFiles(payload);
}

async function next(page) {
  await page.getByRole("dialog").getByRole("button", { name: "Next" }).click();
}

/** Opens the CSV import with the sample file, on the Upload step. */
async function csvUpload(page) {
  await openImport(page);
  await pickFile(page, file("studio-north-tasks.csv", "text/csv", CSV_SAMPLE));
  await page.getByRole("dialog").getByText("Import from CSV").waitFor();
  await page.getByRole("dialog").getByText("6 rows").first().waitFor();
}

async function openSource(page, label, payload, readyText) {
  await openImport(page);
  await page.getByRole("dialog").getByRole("button", { name: label }).click();
  await page.waitForTimeout(400);
  await pickFile(page, payload);
  await page.getByRole("dialog").getByText(readyText).first().waitFor();
}

const settingsProject = (seed) =>
  `/dashboard/settings/projects/${seed.projects.web.id}/general`;
const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;

const PAGE = "[data-slot=settings-page]";
const SHEET = "[role=dialog]";
const TALL = { width: 1440, height: 1400 };

async function reveal(page, selector) {
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
}

const shot = (spec) => spec;

/**
 * Push as a server with VAPID keys reports it, whatever the capture server has.
 * Nothing is subscribed: the switch is never turned on. Permission is granted
 * because a headless browser may report it as blocked.
 */
const pushSetUp =
  (subscriptions = []) =>
  async (page) => {
    await page.context().grantPermissions(["notifications"]);
    await page.route(
      (url) => url.pathname === "/api/notification-preferences/push",
      (route) =>
        route.request().method() === "GET"
          ? route.fulfill({
              status: 200,
              json: {
                available: true,
                publicKey: "docs-shot-public-key",
                subscriptions,
              },
            })
          : route.fallback(),
    );
  };

/** Turns a switch on, unless it already is. */
async function switchOn(page, name) {
  const control = page.getByRole("switch", { name, exact: true });
  if ((await control.getAttribute("aria-checked")) !== "true") {
    await control.click();
  }
}

/** Undoes the shot of the quiet hours: the top bar shows them at night. */
async function quietHoursOff(page) {
  const request = page.context().request;
  const url = `${API_URL}/api/user/preferences`;
  const { preferences } = await (await request.get(url)).json();
  const saved = await request.patch(url, {
    data: {
      notificationSound: {
        ...preferences.notificationSound,
        quietHours: false,
      },
    },
    headers: { Origin: CLIENT_URL },
  });
  if (!saved.ok()) throw new Error(`Quiet hours: ${saved.status()}`);
}

/** Ticks a checkbox, unless it already is. */
async function tick(page, name) {
  const box = page.getByRole("checkbox", { name, exact: true });
  if (!(await box.isChecked())) await box.click();
}

/**
 * The press account's "My tasks" calendar link, created once so the section
 * shows one feed in use and one without a link.
 */
async function ensureMyTasksFeed(page, seed) {
  const request = page.context().request;
  const path = `${API_URL}/api/calendar-feed/workspace/${seed.workspace.id}`;
  const feeds = await (await request.get(path)).json();
  if (!feeds.some((feed) => feed.kind === "my_tasks")) {
    const created = await request.post(path, {
      data: { kind: "my_tasks", name: "My tasks · Studio North" },
      headers: { Origin: CLIENT_URL },
    });
    if (!created.ok()) throw new Error(`Calendar link: ${created.status()}`);
  }
}

/** Fictional apps for the Connected apps list: one over MCP, one over A2A. */
const CONNECTED_APPS = [
  { name: "Planning assistant", resource: "mcp", write: true },
  { name: "Weekly digest agent", resource: "a2a", write: false },
];

/**
 * Connects the apps above to the press account once: each registers, is
 * approved and swaps its code for tokens, as a real client would. The
 * connections end on their own; nothing ever uses them.
 */
async function ensureConnectedApps(page) {
  const request = page.context().request;
  const headers = { Origin: CLIENT_URL };
  const security = await request.get(`${API_URL}/api/user/security`);
  const connected = (await security.json()).connections ?? [];
  for (const app of CONNECTED_APPS) {
    if (connected.some((c) => c.clientName === app.name)) continue;
    const redirectUri = "http://127.0.0.1:33418/callback";
    const registered = await request.post(`${API_URL}/api/mcp/register`, {
      data: { client_name: app.name, redirect_uris: [redirectUri] },
      headers,
    });
    if (!registered.ok()) throw new Error(`Register: ${registered.status()}`);
    const { client_id } = await registered.json();
    const verifier = randomBytes(32).toString("base64url");
    const resource = `${API_URL}/api/${app.resource}`;
    const params = new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri: redirectUri,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state: "docs",
      resource,
    });
    const started = await request.get(
      `${API_URL}/api/mcp/authorize?${params}`,
      { maxRedirects: 0 },
    );
    const location = started.headers().location;
    if (!location) throw new Error(`Authorize: ${started.status()}`);
    const requestId = new URL(location).searchParams.get("request_id");
    const decided = await request.post(
      `${API_URL}/api/mcp/authorize/request/${encodeURIComponent(requestId)}`,
      { data: { approved: true, write: app.write }, headers },
    );
    if (!decided.ok()) throw new Error(`Approve: ${decided.status()}`);
    const code = new URL((await decided.json()).redirect).searchParams.get(
      "code",
    );
    const token = await request.post(`${API_URL}/api/mcp/token`, {
      form: {
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id,
        resource,
      },
    });
    if (!token.ok()) throw new Error(`Token: ${token.status()}`);
  }
}

/**
 * A new calendar link shows its secret URL once. The capture server's own
 * address is swapped for a public-looking one before the app sees it.
 */
async function publicFeedUrls(page) {
  await page.route(
    (url) => url.pathname.startsWith("/api/calendar-feed/"),
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const response = await route.fetch();
      const body = await response.json();
      const swap = (value) =>
        value?.replace(
          /^(https?|webcal):\/\/[^/]+/,
          (_, scheme) =>
            `${scheme === "webcal" ? "webcal" : "https"}://margaya.studionorth.example`,
        );
      await route.fulfill({
        response,
        json: { ...body, url: swap(body.url), webcalUrl: swap(body.webcalUrl) },
      });
    },
  );
}

export default [
  // --- Imports --------------------------------------------------------
  shot({
    name: "data/import-export-row",
    url: settingsProject,
    ready: "Import and export",
    prepare: (page) => reveal(page, section("Import and export")),
    clip: { selector: section("Import and export"), pad: 12 },
  }),
  shot({
    name: "data/import-dialog",
    url: settingsProject,
    ready: "Import and export",
    prepare: openImport,
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    name: "data/csv-upload",
    url: settingsProject,
    ready: "Import and export",
    prepare: csvUpload,
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    name: "data/csv-map",
    url: settingsProject,
    ready: "Import and export",
    prepare: async (page) => {
      await csvUpload(page);
      await next(page);
      await page.getByRole("dialog").getByText("Margaya field").waitFor();
    },
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    name: "data/csv-review",
    url: settingsProject,
    ready: "Import and export",
    prepare: async (page) => {
      await csvUpload(page);
      await next(page);
      await next(page);
      await page.getByRole("dialog").getByText("will be imported").waitFor();
    },
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    // The only shot that really imports: into the owner's sandbox project.
    name: "data/csv-result",
    account: "owner",
    url: () => `/dashboard/settings/projects/${sandbox.id}/general`,
    ready: "Import and export",
    prepare: async (page) => {
      await csvUpload(page);
      await next(page);
      await next(page);
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Import", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Done" })
        .waitFor({ timeout: 60_000 });
    },
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    name: "data/jira-upload",
    url: settingsProject,
    ready: "Import and export",
    prepare: (page) =>
      openSource(
        page,
        "Jira (CSV export)",
        file("studio-north-jira.csv", "text/csv", JIRA_SAMPLE),
        "5 issues",
      ),
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    name: "data/jira-map",
    url: settingsProject,
    ready: "Import and export",
    prepare: async (page) => {
      await openSource(
        page,
        "Jira (CSV export)",
        file("studio-north-jira.csv", "text/csv", JIRA_SAMPLE),
        "5 issues",
      );
      await next(page);
      await page.getByRole("dialog").getByText("Jira status").waitFor();
    },
    clip: { selector: DIALOG, pad: 0 },
    viewport: { width: 1440, height: 1800 },
  }),
  shot({
    // Checking the files writes no pages; the run stays a dry run.
    name: "data/page-import",
    url: settingsProject,
    ready: "Import and export",
    prepare: async (page) => {
      await openImport(page);
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Pages (Markdown or HTML)" })
        .click();
      await page.getByRole("dialog").getByText("Import pages").waitFor();
      // The last file input takes a folder; the first takes files.
      await page
        .locator(`${DIALOG} input[type=file]:not([webkitdirectory])`)
        .first()
        .setInputFiles(PAGE_FILES);
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /^Import \d+ pages?$/ })
        .waitFor({ timeout: 60_000 });
    },
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    name: "data/github-issues-import",
    url: settingsProject,
    ready: "Import and export",
    prepare: async (page) => {
      await openImport(page);
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "GitHub issues" })
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.getByText("Import GitHub issues").waitFor();
      // Only filled in for the picture; Check is never pressed.
      await dialog
        .getByLabel("Repository", { exact: true })
        .fill("studio-north/website");
    },
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    name: "data/trello-upload",
    url: settingsProject,
    ready: "Import and export",
    prepare: (page) =>
      openSource(
        page,
        "Trello (JSON)",
        file("studio-north-content.json", "application/json", TRELLO_SAMPLE),
        "5 items",
      ),
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  ...[
    [
      "trello",
      "Trello (JSON)",
      file("studio-north-content.json", "application/json", TRELLO_SAMPLE),
    ],
    [
      "linear",
      "Linear (CSV)",
      file("studio-north-linear.csv", "text/csv", LINEAR_SAMPLE),
    ],
    [
      "asana",
      "Asana (CSV)",
      file("studio-north-newsletter.csv", "text/csv", ASANA_SAMPLE),
    ],
  ].map(([source, label, payload]) =>
    shot({
      name: `data/${source}-map`,
      url: settingsProject,
      ready: "Import and export",
      prepare: async (page) => {
        await openSource(page, label, payload, "5 items");
        await next(page);
        await page.getByRole("dialog").getByText("Status or list").waitFor();
      },
      clip: { selector: DIALOG, pad: 0 },
      viewport: { width: 1440, height: 1800 },
    }),
  ),

  // --- Exports --------------------------------------------------------
  shot({
    name: "data/new-export-dialog",
    url: "/dashboard/settings/workspace/exports",
    ready: "Previous exports",
    prepare: async (page) => {
      await page.getByRole("button", { name: "New export" }).click();
      await page
        .getByRole("dialog")
        .getByText("One file per project")
        .waitFor();
    },
    clip: { selector: DIALOG, pad: 0 },
  }),
  shot({
    name: "data/previous-exports",
    url: "/dashboard/settings/workspace/exports",
    ready: "Previous exports",
    clip: { selector: PAGE, pad: 0 },
    viewport: { width: 1440, height: 520 },
  }),

  // --- Archives -------------------------------------------------------
  shot({
    name: "data/archives-tasks",
    url: (seed) => `${ws(seed)}/archives`,
    ready: "Retire the legacy pricing PDF",
    clip: { x: 312, y: 0, width: 1128, height: 310 },
  }),
  shot({
    name: "data/archives-projects",
    url: (seed) => `${ws(seed)}/archives?tab=projects`,
    ready: "Brand refresh 2024",
    clip: { x: 312, y: 0, width: 1128, height: 158 },
  }),
  shot({
    name: "data/archived-project-banner",
    url: (seed) => `${ws(seed)}/project/${demo.archivedProjectId}/board`,
    ready: "This project is archived.",
    clip: { x: 312, y: 0, width: 1128, height: 128 },
  }),

  // --- Trash ----------------------------------------------------------
  shot({
    name: "data/project-trash",
    url: (seed) => `/dashboard/settings/projects/${seed.projects.web.id}/trash`,
    ready: "Cookie banner copy",
    prepare: async (page) => {
      await page.getByText(TRASHED_PAGE).waitFor();
      await page.getByText(TRASHED_BOARD).waitFor();
      await page
        .getByRole("button", { name: "More actions for Old footer link audit" })
        .click();
      await page
        .getByRole("menuitem", { name: "Delete permanently" })
        .waitFor();
    },
    keepPointer: true,
    clip: { selector: PAGE, pad: 0 },
    viewport: { width: 1440, height: 760 },
  }),
  shot({
    name: "data/workspace-trash",
    url: "/dashboard/settings/workspace/trash",
    ready: "Spring campaign 2025",
    clip: { selector: PAGE, pad: 0 },
    viewport: { width: 1440, height: 320 },
  }),

  // --- Audit log ------------------------------------------------------
  shot({
    name: "data/audit-log",
    url: "/dashboard/settings/workspace/audit-log",
    ready: "Export CSV",
    clip: { x: 312, y: 48, width: 1128, height: 628 },
  }),
  shot({
    name: "data/audit-log-details",
    url: "/dashboard/settings/workspace/audit-log",
    ready: "Export CSV",
    prepare: async (page) => {
      // The entry is some pages down by now, so show only its kind.
      await page
        .getByRole("combobox")
        .filter({ hasText: "All actions" })
        .click();
      await page.getByRole("option", { name: "Workspace settings" }).click();
      await page
        .locator("tr", { hasText: "Changed workspace settings" })
        .first()
        .getByRole("button", { name: "Show details" })
        .click();
      await page.getByText("IP address").first().waitFor();
    },
    clip: { x: 312, y: 48, width: 1128, height: 560 },
  }),

  // --- Webhooks -------------------------------------------------------
  shot({
    name: "data/webhooks-list",
    url: "/dashboard/settings/workspace/webhooks",
    ready: "Release notifier",
    clip: { selector: PAGE, pad: 0 },
    viewport: { width: 1440, height: 400 },
  }),
  shot({
    name: "data/webhook-create",
    url: "/dashboard/settings/workspace/webhooks",
    ready: "Release notifier",
    prepare: async (page) => {
      await page.getByRole("button", { name: "Create webhook" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Name").fill("Deploy notifier");
      await dialog
        .getByLabel("Endpoint URL")
        .fill("https://deploy.studionorth.example/margaya");
      await dialog.getByText("Choose events", { exact: true }).click();
      await dialog.getByText("Tasks", { exact: true }).first().waitFor();
      // Projects, Statuses, Tasks: tick the Tasks group.
      await dialog.getByRole("checkbox").nth(2).click();
    },
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    name: "data/webhook-deliveries",
    url: () =>
      `/dashboard/settings/workspace/webhooks/${demo.webhookIds["Release notifier"]}`,
    ready: "webhook.ping",
    before: someDeliveries,
    clip: { selector: PAGE, pad: 0 },
    viewport: { width: 1440, height: 620 },
  }),
  shot({
    name: "data/webhook-delivery",
    url: () =>
      `/dashboard/settings/workspace/webhooks/${demo.webhookIds["Release notifier"]}`,
    ready: "webhook.ping",
    before: someDeliveries,
    prepare: async (page) => {
      await page.getByText("webhook.ping").last().click();
      await page.getByRole("dialog").getByText("Request headers").waitFor();
    },
    clip: { selector: SHEET, pad: 0 },
  }),
  shot({
    name: "data/webhook-settings",
    url: () =>
      `/dashboard/settings/workspace/webhooks/${demo.webhookIds["Release notifier"]}?tab=settings`,
    ready: "Rotate secret",
    clip: { selector: PAGE, pad: 0 },
    // Ends below the signing secret card, before the danger zone.
    viewport: { width: 1440, height: 1428 },
  }),

  // --- Account --------------------------------------------------------
  shot({
    name: "account/information",
    url: "/dashboard/settings/account/information",
    ready: "Profile picture",
    clip: { selector: PAGE, pad: 0 },
    viewport: { width: 1440, height: 640 },
  }),
  shot({
    name: "account/delete-account",
    url: "/dashboard/settings/account/information",
    ready: "Profile picture",
    prepare: async (page) => {
      await page.getByRole("button", { name: "Delete account" }).click();
      await page
        .getByRole("alertdialog")
        .getByText("Delete your account?")
        .waitFor();
    },
    clip: { selector: "[role=alertdialog]", pad: 0 },
  }),
  shot({
    name: "account/password",
    url: "/dashboard/settings/account/security",
    ready: "Current password",
    clip: { selector: section("Password"), pad: 12 },
  }),
  shot({
    name: "account/two-factor-setup",
    url: "/dashboard/settings/account/security",
    ready: "Two-factor authentication",
    prepare: async (page) => {
      // Setting up stores a pending secret only: two-factor stays off until
      // a code is verified, so the demo account still signs in normally.
      const box = page.locator(section("Two-factor authentication"));
      await box.getByRole("button", { name: "Turn on" }).click();
      await box.locator("input[type=password]").fill(DEMO_PASSWORD);
      await box.getByRole("button", { name: "Continue" }).click();
      await box.getByText("Setup key").first().waitFor();
      await box.scrollIntoViewIfNeeded();
    },
    clip: { selector: section("Two-factor authentication"), pad: 12 },
    viewport: TALL,
  }),
  shot({
    name: "account/two-factor-required",
    url: "/two-factor-setup",
    ready: "Set up two-factor to continue",
    // The setting is instance wide, so only this browser is told it's on.
    before: async (page) => {
      await page.route("**/api/config", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), requireTwoFactor: true },
        });
      });
      await page.route("**/api/user/security", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), twoFactorRequired: true },
        });
      });
    },
    clip: { selector: "main .max-w-sm", pad: 24 },
  }),
  shot({
    name: "account/sessions",
    url: "/dashboard/settings/account/security",
    ready: "Active sessions",
    // Every capture run signs in again, so the demo account collects dozens
    // of sessions from one local address. Show this device plus fictional
    // ones instead: enough that the list folds behind "Show all sessions".
    before: async (page) => {
      await page.route("**/api/user/security", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        const now = Date.now();
        const at = (minutes) => new Date(now - minutes * 60_000).toISOString();
        const expires = new Date(now + 7 * 86_400_000).toISOString();
        const current = body.sessions.find((s) => s.current);
        const other = (id, userAgent, ipAddress, activeMinutes, startDays) => ({
          id: `docs-shot-${id}`,
          userAgent,
          ipAddress,
          createdAt: at(startDays * 1440),
          lastActiveAt: at(activeMinutes),
          expiresAt: expires,
          current: false,
        });
        const WIN =
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
        await route.fulfill({
          response,
          json: {
            ...body,
            sessions: [
              { ...current, ipAddress: "203.0.113.24" },
              other(
                "desktop",
                `${WIN} MargayaDesktop/1.4.0`,
                "203.0.113.24",
                12,
                3,
              ),
              other(
                "phone",
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
                "198.51.100.7",
                95,
                6,
              ),
              other(
                "laptop",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:144.0) Gecko/20100101 Firefox/144.0",
                "198.51.100.42",
                60 * 26,
                9,
              ),
              other(
                "office",
                `${WIN} Edg/142.0.0.0`,
                "203.0.113.80",
                60 * 50,
                12,
              ),
              other(
                "tablet",
                "Mozilla/5.0 (Linux; Android 15; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
                "198.51.100.19",
                60 * 24 * 4,
                15,
              ),
              other(
                "old",
                `${WIN} Edg/141.0.0.0`,
                "203.0.113.80",
                60 * 24 * 6,
                20,
              ),
            ],
          },
        });
      });
    },
    prepare: (page) => reveal(page, section("Active sessions")),
    clip: { selector: section("Active sessions"), pad: 12 },
    viewport: TALL,
  }),
  shot({
    name: "account/connected-apps",
    url: "/dashboard/settings/account/security",
    ready: "Connected apps",
    before: ensureConnectedApps,
    prepare: async (page) => {
      await page.getByText("Weekly digest agent").waitFor();
      await reveal(page, section("Connected apps"));
    },
    clip: { selector: section("Connected apps"), pad: 12 },
    viewport: TALL,
  }),
  shot({
    name: "account/sign-in-locked",
    url: "/auth/sign-in",
    // Signed out, and the server's answer to too many wrong passwords is
    // played back, so no demo account is really locked.
    before: async (page) => {
      await page.context().clearCookies();
      await page.route("**/api/auth/sign-in/email", (route) =>
        route.fulfill({
          status: 429,
          headers: { "Retry-After": "540" },
          json: {
            code: "SIGN_IN_LOCKED",
            message: "Too many failed attempts. Try again in 9 minutes.",
            retryAfter: 540,
          },
        }),
      );
    },
    ready: "Sign in",
    prepare: async (page) => {
      await page.getByLabel("Email").fill(DEMO_USERS.press.email);
      await page.getByLabel("Password", { exact: true }).fill("not-the-one");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByText("Too many failed attempts").waitFor();
    },
    clip: { selector: "main .max-w-sm", pad: 24 },
  }),
  shot({
    name: "account/working-days",
    url: "/dashboard/settings/workspace/general",
    ready: "Working days",
    // A few fictional days off, kept on the workspace once added.
    before: async (page, seed) => {
      const request = page.context().request;
      const path = `${API_URL}/api/workspace/${seed.workspace.id}/settings`;
      const saved = await request.patch(path, {
        // Far enough ahead to leave the plant's schedule as it is.
        data: { holidays: ["2027-05-01", "2027-12-24", "2027-12-25"] },
        headers: { Origin: CLIENT_URL },
      });
      if (!saved.ok()) throw new Error(`Holidays: ${saved.status()}`);
    },
    async prepare(page) {
      const days = page.locator(
        '[data-slot=settings-row]:has([role=group][aria-label="Working days"])',
      );
      const holidays = page.locator(
        "[data-slot=settings-row]:has(#workspace-holiday-date)",
      );
      await holidays.getByText("Dec 25, 2027").waitFor();
      await days.scrollIntoViewIfNeeded();
      const top = await days.boundingBox();
      const bottom = await holidays.boundingBox();
      // The two rows only, inside the lines that part them from the rows
      // around them.
      const y = Math.ceil(top.y) + 1;
      this.clip = {
        x: Math.floor(top.x),
        y,
        width: Math.ceil(top.width),
        height: Math.floor(bottom.y + bottom.height) - 1 - y,
      };
    },
    viewport: TALL,
  }),
  shot({
    name: "account/api-keys",
    url: "/dashboard/settings/account/developer",
    ready: "Weekly report",
    clip: { selector: PAGE, pad: 0 },
    viewport: { width: 1440, height: 400 },
  }),
  shot({
    name: "account/api-key-create",
    url: "/dashboard/settings/account/developer",
    ready: "Weekly report",
    prepare: async (page) => {
      await page.getByRole("button", { name: "Create API key" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Name").fill("Deploy bot");
      await dialog.getByText("Custom", { exact: true }).click();
      await dialog.getByText("Areas", { exact: true }).waitFor();
    },
    clip: { selector: DIALOG, pad: 0 },
    // The list of areas is long; this height ends it on a whole row.
    viewport: { width: 1440, height: 1106 },
  }),
  shot({
    name: "account/api-key-requests",
    url: "/dashboard/settings/account/developer",
    ready: "Weekly report",
    prepare: async (page) => {
      await page
        .getByRole("button", { name: "Requests made with Weekly report" })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("columnheader", { name: "Duration" })
        .waitFor();
    },
    clip: { selector: SHEET, pad: 0 },
    // The sheet is as tall as the window; a short one avoids empty space.
    viewport: { width: 1440, height: 380 },
  }),
  shot({
    name: "account/notify-me-about",
    url: "/dashboard/settings/account/notifications",
    ready: "Notify me about",
    // The task events only; the modules below have a picture of their own.
    prepare: async function (page) {
      const box = await page
        .locator(section("Notify me about"))
        .first()
        .boundingBox();
      const modules = await page
        .getByText("Modules", { exact: true })
        .last()
        .boundingBox();
      this.clip = {
        x: Math.floor(box.x - 12),
        y: Math.floor(box.y - 12),
        width: Math.ceil(box.width + 24),
        height: Math.ceil(modules.y - box.y - 6),
      };
    },
    viewport: TALL,
  }),
  shot({
    name: "account/module-notices",
    url: "/dashboard/settings/account/notifications",
    ready: "Notify me about",
    prepare: async (page) => {
      // The modules follow the task events, so mark them for the clip.
      const title = page.getByText("Modules", { exact: true }).last();
      await title.waitFor();
      await title.evaluate((element) => {
        let box = element.parentElement;
        while (box && box.querySelectorAll("[role=switch]").length < 2) {
          box = box.parentElement;
        }
        box.setAttribute("data-docs-shot", "modules");
        box.scrollIntoView({ block: "center" });
      });
    },
    clip: { selector: "[data-docs-shot=modules]", pad: 12 },
    viewport: TALL,
  }),
  shot({
    name: "account/delivery-channels",
    url: "/dashboard/settings/account/notifications",
    ready: "Delivery channels",
    before: pushSetUp(),
    prepare: (page) => reveal(page, section("Delivery channels")),
    clip: { selector: section("Delivery channels"), pad: 12 },
    viewport: { width: 1440, height: 2400 },
  }),
  shot({
    name: "account/push-notifications",
    url: "/dashboard/settings/account/notifications",
    ready: "Delivery channels",
    before: pushSetUp([
      {
        id: "docs-shot-phone",
        endpoint: "https://push.example.com/docs-shot-phone",
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
        createdAt: "2026-01-15T09:00:00.000Z",
      },
    ]),
    prepare: (page) => reveal(page, "[data-channel=push]"),
    clip: { selector: "[data-channel=push]", pad: 12 },
    viewport: TALL,
  }),
  shot({
    name: "account/email-digest",
    url: "/dashboard/settings/account/notifications",
    ready: "Notify me about",
    prepare: (page) => reveal(page, section("Email digest")),
    clip: { selector: section("Email digest"), pad: 12 },
    viewport: TALL,
  }),
  shot({
    name: "account/workspace-rules",
    url: "/dashboard/settings/account/notifications",
    ready: "Notify me about",
    prepare: (page) => reveal(page, section("Workspace delivery rules")),
    clip: { selector: section("Workspace delivery rules"), pad: 12 },
    viewport: TALL,
  }),
  shot({
    name: "account/quiet-hours",
    url: "/dashboard/settings/account/notifications",
    ready: "Quiet hours and focus",
    // The page offers the browser's time zone; this one stands in for the
    // capture machine's.
    before: (page) =>
      page.addInitScript(() => {
        const resolved = Intl.DateTimeFormat.prototype.resolvedOptions;
        Intl.DateTimeFormat.prototype.resolvedOptions = function () {
          return { ...resolved.call(this), timeZone: "Europe/Berlin" };
        };
      }),
    // Quiet hours on, with direct mentions let through, for the press
    // account; both are its own preferences.
    prepare: async (page) => {
      await reveal(page, section("Quiet hours and focus"));
      await switchOn(page, "Quiet hours");
      await tick(page, "Direct mentions");
      await page.getByText("Hold these channels").waitFor();
      // Switching it on made the section longer.
      await reveal(page, section("Quiet hours and focus"));
    },
    clip: { selector: section("Quiet hours and focus"), pad: 12 },
    viewport: { width: 1440, height: 2400 },
  }),
  shot({
    name: "account/calendar-feeds",
    url: "/dashboard/settings/account/preferences",
    ready: "Subscribe in calendar",
    before: async (page, seed) => {
      await quietHoursOff(page);
      await ensureMyTasksFeed(page, seed);
    },
    prepare: (page) => reveal(page, section("Subscribe in calendar")),
    clip: { selector: section("Subscribe in calendar"), pad: 12 },
    viewport: TALL,
  }),
  shot({
    name: "account/calendar-feed-link",
    url: "/dashboard/settings/account/preferences",
    ready: "Subscribe in calendar",
    // A new link for My tasks: the old one stops working, which only
    // matters to the capture server.
    before: async (page, seed) => {
      await ensureMyTasksFeed(page, seed);
      await publicFeedUrls(page);
    },
    prepare: async (page) => {
      await reveal(page, section("Subscribe in calendar"));
      await page
        .getByRole("button", {
          name: "Create a new calendar link for My tasks",
        })
        .click();
      await page.getByRole("button", { name: "Create new link" }).click();
      await page.getByText("Your calendar link").waitFor();
      // The dialog selects the link for copying; the picture shows it plain.
      await page.evaluate(() => {
        const input = document.querySelector("[role=dialog] input");
        input?.setSelectionRange?.(0, 0);
        window.getSelection()?.removeAllRanges();
      });
    },
    clip: { selector: DIALOG, pad: 0 },
    viewport: { width: 1440, height: 1000 },
  }),
  shot({
    name: "account/preferences-appearance",
    url: "/dashboard/settings/account/preferences",
    ready: "Appearance",
    clip: { selector: section("Appearance"), pad: 12 },
  }),
  shot({
    name: "account/preferences-theme",
    url: "/dashboard/settings/account/preferences",
    ready: "Appearance",
    prepare: async (page) => {
      // Opens the list only; picking a theme would change the account.
      await page.getByRole("combobox", { name: "Theme" }).click();
      await page.getByRole("option", { name: "High contrast dark" }).waitFor();
    },
    clip: { selector: section("Appearance"), pad: 12 },
  }),
  shot({
    name: "account/customize-sidebar",
    url: "/dashboard/settings/account/preferences",
    ready: "Appearance",
    prepare: async (page) => {
      await page.getByRole("button", { name: "Customize sidebar" }).click();
      await page.getByRole("dialog").getByText("Projects panel").waitFor();
    },
    clip: { selector: DIALOG, pad: 0 },
    viewport: TALL,
  }),
  shot({
    name: "account/display-options",
    url: "/dashboard/settings/account/preferences",
    ready: "Appearance",
    prepare: (page) => reveal(page, section("Display options")),
    clip: { selector: section("Display options"), pad: 12 },
    viewport: TALL,
  }),
];
