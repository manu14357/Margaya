/**
 * Screenshots for the Pages guide (apps/docs/core/functional/pages.mdx): the
 * list, the editor and its side panel, threaded comments, tags, the daily
 * journal, collections, database views, synced pages and a page's canvas.
 *
 * LOCAL DEVELOPMENT ONLY. Builds on the planning seed (planning.mjs makes the
 * Content migration notes sub-page and the Migration notes template).
 * ensurePagesDemo() then adds to Studio North's "Website relaunch" project,
 * through the public API, the first time and in place afterwards:
 * - workspace page tags on the relaunch pages;
 * - a launch runbook with nested headings and a synced block of the on-call
 *   contacts page;
 * - a launch tracker whose database has a table, a kanban and a calendar view;
 * - a homepage messaging page with its canvas (page note plus sticky notes);
 * - three journal days for the press user, and a "Launch docs" collection;
 * - a comment thread on a passage of the runbook, with replies and
 *   reactions. The thread's anchor lives in the page's live document, so it
 *   is made once in a browser, as Priya, by selecting the text, and the
 *   runbook's content is never rewritten afterwards (that would detach it).
 */

import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.PRESS_API_URL ??= "http://127.0.0.1:1337";
process.env.PRESS_CLIENT_URL ??= "http://localhost:5173";
const { API_URL, CLIENT_URL, DEMO_USERS, DEMO_WORKSPACE, signIn } =
  await import("../../press/seed-demo.mjs");
const { TEMPLATE_NAME } = await import("./planning.mjs");

const REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../..",
);
const DEMO_PASSWORD = "Margaya-Press-Demo-2026!";

const PLAN = "Relaunch plan";
const SUB_PAGE = "Content migration notes";
const RUNBOOK = "Launch runbook";
const CONTACTS = "On-call contacts";
const TRACKER = "Launch tracker";
const MESSAGING = "Homepage messaging";
const COLLECTION = "Launch docs";

const TAGS = [
  ["Launch", "green"],
  ["Spec", "purple"],
  ["Research", "yellow"],
  ["Meeting notes", "teal"],
];
const PAGE_TAGS = {
  [PLAN]: ["Launch", "Spec"],
  [SUB_PAGE]: ["Launch"],
  [RUNBOOK]: ["Launch"],
  [TRACKER]: ["Launch"],
  [MESSAGING]: ["Research"],
};

/** The passage of the runbook the thread is about. */
const QUOTE = "Jonas switches the records at 10:00";
const THREAD = [
  [
    "priya",
    "Can we switch at 09:30? Support starts at 10:00 and wants the new site live by then.",
  ],
  ["jonas", "09:30 works for me. I'll move the DNS window."],
  ["press", "Thanks both. I'll update the launch email too."],
];
/** Old flat comments from earlier seeds: each became a page-level thread. */
const OLD_COMMENTS = [
  "Can we move the launch checklist above the goals?",
  "Works for me. I'll add the design sign-off to it.",
  "Done, thanks both. Let's review it on Friday.",
];

const CONTACTS_MARKDOWN = [
  "Who to call on launch day. Keep this list current: it shows in the runbook too.",
  "",
  "- **Release lead:** Elena Marsh",
  "- **Frontend:** Sofia Duarte",
  "- **Platform:** Jonas Weber",
  "- **Design:** Priya Raman",
].join("\n");

const runbookMarkdown = (contactsId) =>
  [
    "The order of work on launch day. Each step names its owner.",
    "",
    "# Launch day",
    "",
    "## Before the release",
    "",
    "### Freeze the content",
    "",
    "No edits in the CMS after 09:00. Sofia announces the freeze in the team channel.",
    "",
    "### Smoke tests",
    "",
    "- [ ] Sign up, sign in and reset a password",
    "- [ ] Buy each plan with a test card",
    "",
    "## Go live",
    "",
    "### Switch the DNS",
    "",
    "Jonas switches the records at 10:00 and watches the error rate for an hour.",
    "",
    "## After the release",
    "",
    "### Watch the dashboards",
    "",
    "#### Who to call",
    "",
    `<margaya-synced-page id="${contactsId}" />`,
    "",
  ].join("\n");

const MESSAGING_MARKDOWN = [
  "What the new homepage says, and why.",
  "",
  "## Headline options",
  "",
  "- Plan, build and ship in one place",
  "- Your whole team, one plan",
  "",
  "## Proof points",
  "",
  "- [x] Three customer quotes approved",
  "- [ ] Numbers from the annual report",
].join("\n");

// ---------------------------------------------------------------------------
// The launch tracker database

const DAY = 24 * 60 * 60 * 1000;
function isoDay(offset) {
  const date = new Date(Date.now() + offset * DAY);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function trackerData(people) {
  const option = (id, name, color, position) => ({
    id,
    name,
    color,
    position,
  });
  const property = (id, name, type, position, extra = {}) => ({
    id,
    name,
    type,
    position,
    numberFormat: "plain",
    currency: "USD",
    options: [],
    ...extra,
  });
  const properties = [
    property("p-name", "Item", "title", 1),
    property("p-status", "Status", "select", 2, {
      options: [
        option("o-todo", "Not started", "gray", 1),
        option("o-doing", "In progress", "orange", 2),
        option("o-done", "Done", "green", 3),
      ],
    }),
    property("p-owner", "Owner", "member", 3),
    property("p-start", "Start", "date", 4),
    property("p-end", "End", "date", 5),
    property("p-area", "Area", "select", 6, {
      options: [
        option("o-design", "Design", "purple", 1),
        option("o-web", "Frontend", "teal", 2),
        option("o-platform", "Platform", "blue", 3),
        option("o-content", "Content", "pink", 4),
      ],
    }),
  ];
  const rows = [
    ["Pricing page copy", "o-doing", "sofia", -3, 2, "o-content"],
    ["Homepage hero", "o-done", "priya", -12, -6, "o-design"],
    ["Checkout tests", "o-todo", "jonas", 4, 6, "o-platform"],
    ["Blog redirects", "o-doing", "jonas", -1, 3, "o-platform"],
    ["Customer stories", "o-todo", "press", 6, 10, "o-content"],
    ["Accessibility audit", "o-todo", "sofia", 8, 9, "o-web"],
    ["Launch email", "o-todo", "press", 12, 12, "o-content"],
  ].map(([name, status, who, start, end, area], index) => ({
    id: `r-${index + 1}`,
    position: index + 1,
    createdAt: new Date(Date.now() - 20 * DAY).toISOString(),
    createdBy: people.press.id,
    pageId: null,
    cells: {
      "p-name": name,
      "p-status": status,
      "p-owner": [people[who].id],
      "p-start": isoDay(start),
      "p-end": isoDay(end),
      "p-area": area,
    },
  }));
  const view = (id, name, type, position, extra = {}) => ({
    id,
    name,
    type,
    position,
    columns: {},
    filter: { type: "group", id: "root", mode: "and", children: [] },
    sorts: [],
    groupBy: null,
    dateProperty: null,
    endDateProperty: null,
    ...extra,
  });
  return {
    version: 1,
    title: "Launch work",
    properties,
    rows,
    views: [
      view("v-table", "All items", "table", 1, {
        columns: {
          "p-end": { width: null, hidden: true, position: null, stat: null },
        },
      }),
      view("v-board", "By status", "kanban", 2, {
        groupBy: {
          propertyId: "p-status",
          hideEmpty: false,
          dateBucket: "month",
        },
      }),
      view("v-calendar", "Schedule", "calendar", 3, {
        dateProperty: "p-start",
        endDateProperty: "p-end",
      }),
    ],
    people: Object.fromEntries(
      Object.entries(people).map(([key, session]) => [
        session.id,
        DEMO_USERS[key].name,
      ]),
    ),
  };
}

const escapeAttribute = (value) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const trackerMarkdown = (people) =>
  [
    "Everything that has to land before launch, with its owner and dates.",
    "",
    `<margaya-database id="launch-tracker" data="${escapeAttribute(JSON.stringify(trackerData(people)))}">`,
    "",
    "| Item |",
    "| --- |",
    "",
    "</margaya-database>",
    "",
  ].join("\n");

// ---------------------------------------------------------------------------
// The seed

const asList = (body, key) =>
  Array.isArray(body) ? body : (body?.[key] ?? []);

async function ensurePage(session, projectId, pages, spec) {
  let page = pages.find((p) => p.title === spec.title);
  if (page && spec.keep) return page;
  if (!page) {
    page = await session.call("POST", `/page/project/${projectId}`, {
      title: spec.title,
      logoKind: "emoji",
      logoValue: spec.emoji,
      content: spec.markdown,
      ...(spec.parentId ? { parentId: spec.parentId } : {}),
    });
  } else {
    await session.call("PUT", `/page/${page.id}/content`, {
      markdown: spec.markdown,
    });
  }
  return page;
}

/** Selects the quoted passage as Priya and starts a thread on it. */
async function startTextThread(pageUrl) {
  const { chromium } = createRequire(path.join(REPO, "tests/e2e/package.json"))(
    "@playwright/test",
  );
  const browser = await chromium.launch({
    channel: "msedge",
    args: ["--host-resolver-rules=MAP localhost 127.0.0.1"],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
    });
    const signedIn = await context.request.post(
      `${API_URL}/api/auth/sign-in/email`,
      {
        data: { email: DEMO_USERS.priya.email, password: DEMO_PASSWORD },
        headers: { Origin: CLIENT_URL },
      },
    );
    if (!signedIn.ok()) throw new Error("Sign-in as Priya failed");
    const page = await context.newPage();
    await page.goto(new URL(pageUrl, CLIENT_URL).href);
    const passage = page.locator(".ProseMirror").getByText(QUOTE).first();
    await passage.waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500);
    await passage.evaluate((element, quote) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node && !node.textContent.includes(quote))
        node = walker.nextNode();
      const start = node.textContent.indexOf(quote);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + quote.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }, QUOTE);
    const box = await passage.boundingBox();
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.up();
    await page
      .getByRole("button", { name: "Comment", exact: true })
      .first()
      .click();
    // The new thread's composer is the one with a Cancel button.
    const composer = page
      .getByRole("button", { name: "Cancel", exact: true })
      .first()
      .locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");
    await composer.waitFor({ timeout: 30_000 });
    await composer.locator("[contenteditable=true]").first().click();
    await page.keyboard.type(THREAD[0][1]);
    await composer
      .getByRole("button", { name: "Comment", exact: true })
      .click();
    await page.getByText(THREAD[0][1]).first().waitFor({ timeout: 30_000 });
  } catch (error) {
    await browser
      .contexts()[0]
      ?.pages()[0]
      ?.screenshot({
        path: path.join(os.tmpdir(), "docs-shot-page-thread.png"),
      })
      .catch(() => {});
    throw new Error(`Starting the page thread failed: ${error.message}`);
  } finally {
    await browser.close();
  }
}

async function ensurePagesDemo() {
  const s = {};
  for (const key of ["press", "priya", "sofia", "jonas"]) {
    s[key] = await signIn(DEMO_USERS[key]);
  }
  const press = s.press;
  const workspace = (await press.get("/auth/organization/list")).find(
    (w) => w.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  for (const session of Object.values(s)) {
    await session.call("POST", "/auth/organization/set-active", {
      organizationId: workspace.id,
    });
  }
  const projects = await press.get("/project", { workspaceId: workspace.id });
  const web = projects.find((p) => p.slug === "WEB");
  if (!web) throw new Error("Run scripts/press/seed-demo.mjs first");

  let pages = asList(await press.get(`/page/project/${web.id}`), "pages");
  const plan = pages.find((p) => p.title === PLAN);
  const subPage = pages.find((p) => p.title === SUB_PAGE);
  if (!plan || !subPage) throw new Error("The planning seed is missing");

  // Pages, oldest first, so the relaunch plan stays the last edited one.
  const contacts = await ensurePage(press, web.id, pages, {
    title: CONTACTS,
    emoji: "📟",
    markdown: CONTACTS_MARKDOWN,
  });
  const runbook = await ensurePage(press, web.id, pages, {
    title: RUNBOOK,
    emoji: "🧭",
    markdown: runbookMarkdown(contacts.id),
    keep: true,
  });
  const tracker = await ensurePage(press, web.id, pages, {
    title: TRACKER,
    emoji: "📋",
    markdown: trackerMarkdown(s),
  });
  const messaging = await ensurePage(press, web.id, pages, {
    title: MESSAGING,
    emoji: "💬",
    markdown: MESSAGING_MARKDOWN,
  });

  // The canvas: the page note, sized to its content, plus notes beside it.
  const canvas = await press.call("POST", `/page-canvas/${messaging.id}`);
  const { elements: onCanvas } = await press.get(
    `/whiteboard/${canvas.whiteboardId}/content`,
  );
  const pageNote = onCanvas.find(
    (element) => element.type === "page" && element.display === "note",
  );
  await press.call("POST", `/whiteboard/${canvas.whiteboardId}/elements`, {
    elements: [
      ...(pageNote
        ? [{ ...pageNote, x: 0, y: 0, width: 620, height: 440 }]
        : []),
      ...[
        ["canvas-note-1", 680, 0, "Lead with the time saved", "#d9f99d"],
        [
          "canvas-note-2",
          900,
          0,
          "Show the board, not a stock photo",
          "#bae6fd",
        ],
        ["canvas-note-3", 680, 240, "Quote from the agency pilot", "#fff3bf"],
      ].map(([id, x, y, text, fillColor]) => ({
        id,
        type: "sticky",
        x,
        y,
        width: 190,
        height: 190,
        text,
        fillColor,
      })),
    ],
  });

  // Tags, shared by the workspace.
  const existingTags = asList(
    await press.get(`/page-tag/workspace/${workspace.id}`),
    "tags",
  );
  const tagIds = {};
  for (const [name, color] of TAGS) {
    const tag =
      existingTags.find((t) => t.name === name) ??
      (await press.call("POST", `/page-tag/workspace/${workspace.id}`, {
        name,
        color,
      }));
    tagIds[name] = tag.id;
  }
  pages = asList(await press.get(`/page/project/${web.id}`), "pages");
  for (const [title, names] of Object.entries(PAGE_TAGS)) {
    const page = pages.find((p) => p.title === title);
    for (const name of names) {
      await press.call("PUT", `/page-tag/page/${page.id}/${tagIds[name]}`);
    }
  }

  // The press user's journal: today, yesterday and three days ago.
  const journal = [
    [
      0,
      [
        "## Standup",
        "",
        "- Pricing page review moved to Thursday",
        "- [ ] Send the migration notes to Jonas",
        "",
        "## Notes",
        "",
        "The new hero tested well with the sales team.",
      ].join("\n"),
    ],
    [-1, "- [x] Agree the launch date with Priya\n- [x] Book the DNS window"],
    [-3, "Kick-off for the relaunch. Scope is frozen for Sprint 14."],
  ];
  let todayEntry = null;
  for (const [offset, markdown] of journal) {
    const date = isoDay(offset);
    const title = new Intl.DateTimeFormat("en-US", {
      dateStyle: "full",
      timeZone: "UTC",
    }).format(new Date(`${date}T12:00:00Z`));
    const { page } = await press.call(
      "POST",
      `/page-journal/project/${web.id}`,
      {
        date,
        title,
      },
    );
    await press.call("PUT", `/page/${page.id}/content`, { markdown });
    if (offset === 0) todayEntry = page;
  }

  // A collection: the launch pages, from every project.
  const collections = asList(
    await press.get(`/page-collection/workspace/${workspace.id}`),
    "collections",
  );
  const rules = { tagIds: [tagIds.Launch], updatedWithinDays: 30 };
  let collection = collections.find((c) => c.name === COLLECTION);
  if (!collection) {
    collection = await press.call(
      "POST",
      `/page-collection/workspace/${workspace.id}`,
      { name: COLLECTION, rules },
    );
  } else {
    await press.call("PATCH", `/page-collection/${collection.id}`, { rules });
  }

  // Earlier seeds left flat comments on the plan; they became threads.
  const { threads } = await press.get(`/page/${plan.id}/threads`);
  for (const thread of threads) {
    if (OLD_COMMENTS.includes(thread.comments[0]?.content?.trim())) {
      await press.call("DELETE", `/page/${plan.id}/threads/${thread.id}`);
    }
  }

  // Comments: one thread on a passage of the runbook.
  const target = runbook.id;
  const pageUrl = `/dashboard/workspace/${workspace.id}/project/${web.id}/pages/${target}`;
  const find = async () =>
    (await press.get(`/page/${target}/threads`)).threads.find(
      (thread) => thread.anchorKind === "text" && thread.quote === QUOTE,
    );
  let thread = await find();
  if (!thread) {
    // The press user stops watching first, so the thread stays out of their
    // inbox; their own reply below watches the page again.
    await press.request("DELETE", `/page/${target}/subscription`);
    await startTextThread(pageUrl);
    thread = await find();
    if (!thread) throw new Error("The page thread didn't save");
  }
  if (thread.resolvedAt) {
    await press.call("PATCH", `/page/${target}/threads/${thread.id}`, {
      resolved: false,
    });
  }
  for (const [who, content] of THREAD.slice(1)) {
    if (thread.comments.some((comment) => comment.content.trim() === content)) {
      continue;
    }
    await s[who].call("POST", `/page/${target}/threads/${thread.id}/comments`, {
      content,
    });
  }
  thread = await find();
  const first = thread.comments[0];
  for (const [who, emoji] of [
    ["press", "thumbs_up"],
    ["sofia", "thumbs_up"],
    ["jonas", "eyes"],
  ]) {
    await s[who].request(
      "PUT",
      `/page/${target}/threads/${thread.id}/comments/${first.id}/reactions/${emoji}`,
    );
  }

  return {
    workspaceId: workspace.id,
    projectId: web.id,
    planId: plan.id,
    runbookId: runbook.id,
    contactsId: contacts.id,
    trackerId: tracker.id,
    messagingId: messaging.id,
    todayEntryId: todayEntry.id,
    collectionId: collection.id,
  };
}

export const demo = await ensurePagesDemo();

// ---------------------------------------------------------------------------
// Shots

// The app sidebars take the first 312 CSS pixels at the default 1440 width.
const CONTENT = 312;
const pagesPath = () =>
  `/dashboard/workspace/${demo.workspaceId}/project/${demo.projectId}/pages`;
const pagePath = (id, query = "") => `${pagesPath()}/${id}${query}`;
const content = (height, y = 0) => ({
  x: CONTENT,
  y,
  width: 1440 - CONTENT,
  height,
});
const dialog = { selector: "[role=dialog]", pad: 16 };

/** Puts an invisible box over the union of the given locators, for clipping. */
async function markUnion(page, locators, pad = 0) {
  const boxes = [];
  for (const locator of locators) {
    const box = await locator.first().boundingBox();
    if (box) boxes.push(box);
  }
  if (boxes.length === 0) throw new Error("Nothing to clip");
  const left = Math.min(...boxes.map((b) => b.x)) - pad;
  const top = Math.min(...boxes.map((b) => b.y)) - pad;
  const right = Math.max(...boxes.map((b) => b.x + b.width)) + pad;
  const bottom = Math.max(...boxes.map((b) => b.y + b.height)) + pad;
  await page.evaluate(
    ([left, top, width, height]) => {
      document.querySelector("[data-docs-shot-box]")?.remove();
      const box = document.createElement("div");
      box.setAttribute("data-docs-shot-box", "");
      Object.assign(box.style, {
        position: "fixed",
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
        pointerEvents: "none",
      });
      document.body.append(box);
    },
    [left, top, right - left, bottom - top],
  );
}
const MARKED = { selector: "[data-docs-shot-box]", pad: 12 };

const openPanel = async (page, tab) => {
  await page.getByRole("button", { name: /panel/i }).last().click();
  await page.getByRole("tab", { name: tab }).first().click();
};

/** Scrolls the launch tracker's database to the top, on the given view. */
async function showDatabase(page, view) {
  if (view) {
    await page.getByRole("tab", { name: view }).first().click();
    await page.waitForTimeout(500);
  }
  await page
    .getByRole("tab", { name: "All items" })
    .first()
    .evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.mouse.move(800, 500);
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(500);
}

/** Waits for a page's live editor rather than its loading state. */
const RUNBOOK_READY = "Each step names its owner";
const PLAN_READY = "Pricing page signed off";

export default [
  {
    name: "pages/pages-list",
    url: () => pagesPath(),
    ready: SUB_PAGE,
    clip: content(420),
  },
  {
    name: "pages/editor",
    url: () => pagePath(demo.planId),
    ready: PLAN_READY,
    clip: content(640),
  },
  {
    name: "pages/side-panel",
    url: () => pagePath(demo.runbookId),
    ready: RUNBOOK_READY,
    prepare: (page) => openPanel(page, "Outline"),
    clip: content(640),
  },
  {
    name: "pages/page-comments",
    url: () => pagePath(demo.runbookId),
    ready: RUNBOOK_READY,
    prepare: async (page) => {
      await openPanel(page, "Comments");
      await page.getByText(THREAD[2][1]).first().waitFor();
      await page
        .locator(".ProseMirror p")
        .filter({ hasText: QUOTE })
        .first()
        .evaluate((element) => element.scrollIntoView({ block: "center" }));
    },
    clip: content(720),
    viewport: { width: 1440, height: 900 },
  },
  {
    name: "pages/page-menu",
    url: () => pagePath(demo.planId),
    ready: PLAN_READY,
    prepare: async (page) => {
      await page.locator('[aria-label="Page actions"]').click();
      await markUnion(page, [
        page.locator('[aria-label="Page actions"]'),
        page.getByRole("menu"),
      ]);
    },
    clip: MARKED,
  },
  {
    name: "pages/template-picker",
    url: () => pagesPath(),
    ready: SUB_PAGE,
    prepare: async (page) => {
      await page.locator('[aria-label="More ways to create a page"]').click();
      await page
        .getByRole("menuitem", { name: "New page from template" })
        .click();
      await page.getByText(TEMPLATE_NAME).first().waitFor();
    },
    clip: dialog,
  },
  {
    name: "pages/publish-dialog",
    url: () => pagePath(demo.planId),
    ready: PLAN_READY,
    prepare: async (page) => {
      await page.locator('[aria-label="Page actions"]').click();
      await page.getByRole("menuitem", { name: "Publish to web" }).click();
      await page.getByText("Public link").first().waitFor();
    },
    clip: dialog,
  },
  {
    name: "pages/tags",
    url: () => pagePath(demo.planId),
    ready: PLAN_READY,
    prepare: async (page) => {
      await page.getByRole("button", { name: "Edit tags" }).first().click();
      await page.getByPlaceholder("Search or create a tag").waitFor();
      await markUnion(page, [
        page.locator('[data-slot="page-tags"]'),
        page.locator('[data-slot="popover-popup"]').last(),
      ]);
    },
    clip: MARKED,
  },
  {
    name: "pages/journal",
    url: () => `${pagesPath()}?tab=journal`,
    ready: "Recent entries",
    clip: content(640),
  },
  {
    name: "pages/collection",
    url: () =>
      `/dashboard/workspace/${demo.workspaceId}/page-collections/${demo.collectionId}`,
    ready: RUNBOOK,
    clip: { x: 0, y: 0, width: 1440, height: 400 },
  },
  {
    name: "pages/offline",
    url: () => pagePath(demo.planId),
    ready: PLAN_READY,
    prepare: async (page) => {
      await page.context().setOffline(true);
      // The browser's offline event reaches the badge at once.
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      const badge = page.getByText("Offline", { exact: true }).first();
      await badge.waitFor({ timeout: 30_000 });
      await badge.hover();
      await page.waitForTimeout(800);
      await markUnion(page, [
        badge,
        page.locator('[aria-label="Page actions"]'),
        page
          .getByRole("tooltip")
          .or(page.locator('[data-slot="tooltip-popup"]'))
          .first(),
      ]);
    },
    keepPointer: true,
    clip: MARKED,
  },
  {
    name: "pages/database-table",
    url: () => pagePath(demo.trackerId),
    ready: "Accessibility audit",
    viewport: { width: 1440, height: 1000 },
    prepare: (page) => showDatabase(page),
    clip: content(820),
  },
  {
    name: "pages/database-kanban",
    url: () => pagePath(demo.trackerId),
    ready: "Accessibility audit",
    viewport: { width: 1440, height: 1000 },
    prepare: (page) => showDatabase(page, "By status"),
    clip: content(900),
  },
  {
    name: "pages/database-calendar",
    url: () => pagePath(demo.trackerId),
    ready: "Accessibility audit",
    viewport: { width: 1440, height: 1100 },
    prepare: (page) => showDatabase(page, "Schedule"),
    clip: content(990),
  },
  {
    name: "pages/synced-block",
    url: () => pagePath(demo.runbookId),
    ready: RUNBOOK_READY,
    prepare: async (page) => {
      const block = page.getByText(`Synced from ${CONTACTS}`).first();
      await block.waitFor({ timeout: 60_000 });
      await page
        .getByText("Release lead:")
        .first()
        .waitFor({ timeout: 60_000 });
      await block.scrollIntoViewIfNeeded();
      await page.mouse.move(800, 500);
      await page.mouse.wheel(0, 420);
    },
    clip: content(640),
  },
  {
    name: "pages/canvas",
    url: () => pagePath(demo.messagingId, "?view=canvas"),
    prepare: async (page) => {
      const canvas = page.getByRole("application", {
        name: "Whiteboard canvas",
      });
      await canvas.waitFor();
      await page.waitForTimeout(1500);
      await canvas.focus();
      await page.keyboard.press("Shift+1");
      await page.waitForTimeout(600);
    },
    clip: content(900),
    viewport: { width: 1440, height: 900 },
  },
];
