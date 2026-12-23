/**
 * Screenshots of the workspace settings the guides describe: All settings and
 * its search, the Get started checklist, Groups, Roles, Sign-in security and
 * the locked screen, Approval policies, Automation, Backups, Exports,
 * Extensions, OAuth apps, AI skills and AI memory
 * (apps/docs/core/functional/settings-overview.mdx, get-started-checklist.mdx,
 * workspace-groups.mdx, who-can-do-what.mdx, sign-in-security.mdx,
 * approval-policies.mdx, workspace-automation.mdx, workspace-backup.mdx,
 * export-workspace.mdx, extensions.mdx, oauth-apps.mdx and
 * ai-skills-and-memory.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. ensureSettings() looks each fictional record up
 * before it makes it. Secrets that a page shows once are never made for a
 * picture, and the idle lock is only turned on in the shot's own browser.
 */

import {
  API_URL,
  DEMO_USERS,
  DEMO_WORKSPACE,
  signIn,
} from "../../press/seed-demo.mjs";

await ensureSettings();

const VIEWPORT = { width: 1440, height: 900 };
const DIALOG = { selector: "[role=dialog]", pad: 0 };
const setting = (name, path, ready, more = {}) => ({
  name,
  url: `/dashboard/settings/workspace/${path}`,
  ready,
  viewport: VIEWPORT,
  ...more,
});
const click = (page, role, name) =>
  page.getByRole(role, { name }).first().click();
const dialogOf = (page) => page.getByRole("dialog").last();
/** Scrolls so that a text is near the top of the page. */
const toTop = async (page, text) => {
  await page
    .getByText(text, { exact: true })
    .first()
    .evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.mouse.move(900, 600);
  await page.mouse.wheel(0, -90);
};

/** Turns AI on for this browser only: the pages say it is off otherwise. */
const aiOn = (page) =>
  page.route(/\/api\/ai\/availability/, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({
      response: answer,
      json: {
        ...(await answer.json()),
        available: true,
        instanceEnabled: true,
        configured: true,
        workspaceEnabled: true,
        projectEnabled: true,
        canUse: true,
        canManage: true,
      },
    });
  });

export default [
  {
    name: "settings/search",
    url: "/dashboard/settings",
    ready: "All settings",
    prepare: async (page) => {
      await page.getByPlaceholder("Search settings").first().fill("paper");
      await page.waitForTimeout(600);
    },
    viewport: VIEWPORT,
  },
  setting("settings/company-documents", "general", "Company details", {
    prepare: (page) => toTop(page, "Company details"),
    viewport: { width: 1440, height: 1160 },
  }),
  setting("settings/checklist", "get-started", "Review who can do what"),
  setting("settings/checklist-owner", "get-started", "Review who can do what", {
    prepare: async (page) => {
      await click(page, "button", /^Owner and date for Review/);
      await page.getByText("Who looks after it").first().waitFor();
    },
  }),
  setting("settings/groups", "groups", "Line 2 crew"),
  setting("settings/add-group", "groups", "Line 2 crew", {
    prepare: async (page) => {
      await click(page, "button", "Add group");
      const dialog = dialogOf(page);
      await dialog.getByLabel("Name").first().fill("Night shift");
      for (const name of ["Jonas Weber", "Sofia Duarte"]) {
        await dialog.getByText(name).first().click();
      }
    },
    clip: DIALOG,
  }),
  setting("settings/roles", "roles", "Workspace roles", {
    prepare: (page) =>
      page
        .getByText("Can create and manage tasks and projects.")
        .first()
        .click(),
  }),
  setting("settings/role-matrix", "roles", "Permission matrix", {
    prepare: (page) => toTop(page, "Permission matrix"),
  }),
  setting("settings/who-can", "roles", "Who can do what", {
    prepare: async (page) => {
      const section = page
        .getByText("Choose a permission to see who has it.")
        .first();
      await section.scrollIntoViewIfNeeded();
      await page
        .getByPlaceholder("Search permissions")
        .last()
        .fill("Delete tasks");
      await page.waitForTimeout(800);
      await page
        .getByRole("button", { name: "Delete", exact: true })
        .last()
        .click();
      await page
        .getByText(/members have it$/)
        .first()
        .waitFor();
      await page.waitForTimeout(400);
      await toTop(page, "Who can do what");
    },
  }),
  setting("settings/sign-in-security", "sign-in-security", "Email domains"),
  setting("settings/approval-policies", "approvals", "Engineering releases"),
  setting("settings/new-approval-policy", "approvals", "Engineering releases", {
    prepare: async (page) => {
      await click(page, "button", "New policy");
      const dialog = dialogOf(page);
      await dialog.getByLabel("Name").first().fill("Tooling changes");
      await dialog.getByText("Priya Raman").first().click();
      await dialog.getByText("Jonas Weber").first().click();
    },
    clip: DIALOG,
  }),
  setting("settings/automation", "automation", "Machine down"),
  setting("settings/automation-editor", "automation", "Machine down", {
    prepare: async (page) => {
      await click(page, "button", /^Edit Machine down/);
      await page.getByLabel("Rule name").first().waitFor();
      await toTop(page, "Rule name");
    },
  }),
  setting("settings/automation-canvas", "automation", "Critical NCR", {
    prepare: async (page) => {
      await click(page, "button", /^Edit Critical NCR/);
      await page.waitForTimeout(1_500);
      await toTop(page, "Rule name");
    },
    viewport: { width: 1440, height: 1100 },
  }),
  setting("settings/backups", "backups", "Back up now"),
  setting("settings/restore-check", "backups", "Choose backup file", {
    // Checks a backup of this workspace. Nothing is written by a check.
    prepare: async (page, seed) => {
      const api = page.context().request;
      const rows = await (
        await api.get(
          `${API_URL}/api/workspace-backup?workspaceId=${seed.workspace.id}`,
        )
      ).json();
      const backup = rows.items.find((row) => row.sizeBytes);
      const file = await api.get(
        `${API_URL}/api/task-export/${backup.id}/download`,
      );
      if (!file.ok()) throw new Error(`backup: ${file.status()}`);
      await page.locator("input[type=file]").setInputFiles({
        name: "studio-north-backup.zip",
        mimeType: "application/zip",
        buffer: await file.body(),
      });
      await page
        .getByRole("button", { name: "Restore into new workspace" })
        .waitFor({ timeout: 120_000 });
      await toTop(page, "Restore a backup");
    },
  }),
  setting("settings/export-workspace", "exports", "Whole workspace", {
    prepare: async (page) => {
      await click(page, "button", "Export workspace");
      await dialogOf(page).getByText("Include files").first().waitFor();
    },
    clip: DIALOG,
  }),
  setting("settings/extensions", "extensions", "Shift report"),
  setting("settings/add-extension", "extensions", "Shift report", {
    prepare: async (page) => {
      await click(page, "button", "Add extension");
      const dialog = dialogOf(page);
      await dialog.getByLabel("Name").first().fill("Tool finder");
      await dialog
        .getByLabel("Page address")
        .fill("https://apps.studionorth.example/tools");
    },
    clip: DIALOG,
  }),
  setting("settings/oauth-apps", "oauth-apps", "Shift planner"),
  setting("settings/register-oauth-app", "oauth-apps", "Shift planner", {
    prepare: async (page) => {
      await click(page, "button", "Register app");
      const dialog = dialogOf(page);
      await dialog.getByLabel("Name").first().fill("Machine monitor");
      await dialog
        .getByLabel("Redirect addresses")
        .fill("https://monitor.studionorth.example/callback");
    },
    clip: DIALOG,
  }),
  setting("ai/skills", "ai-skills", "Release notes", { before: aiOn }),
  setting("ai/memory", "ai-memory", "We write dates as day month year", {
    before: aiOn,
  }),
];

async function ensureSettings() {
  const press = await signIn(DEMO_USERS.press);
  const people = {};
  for (const key of ["priya", "jonas", "theo", "sofia"]) {
    people[key] = await signIn(DEMO_USERS[key]);
  }
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  const listOf = (answer) =>
    Array.isArray(answer)
      ? answer
      : (Object.values(answer ?? {}).find(Array.isArray) ?? []);
  const day = (offset) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const projects = await press.get("/project", { workspaceId: id });
  const project = (name) =>
    projects.find((entry) => entry.name === name) ?? projects[0];

  // -------------------------------------------------------------- groups
  const groups = listOf(await press.get(`/workspace/${id}/groups`));
  const GROUPS = [
    ["Early shift", [people.jonas.id, people.theo.id]],
    ["Line 2 crew", [people.jonas.id, people.sofia.id, people.theo.id]],
    ["Quality leads", [press.id, people.priya.id]],
  ];
  const group = {};
  for (const [name, memberIds] of GROUPS) {
    const found =
      groups.find((entry) => entry.name === name) ??
      (await press.call("POST", `/workspace/${id}/groups`, {
        name,
        memberIds,
      }));
    group[name] = found.id ?? found.group?.id;
  }

  // --------------------------------------------------- approval policies
  const policies = listOf(
    await press.get(`/workspace/${id}/approval-policies`),
  );
  const POLICIES = [
    {
      recordType: "change_request",
      name: "Engineering releases",
      approverUserIds: [people.priya.id, people.jonas.id],
      ordered: true,
    },
    {
      recordType: "purchase_order",
      name: "Orders over 5,000",
      minAmount: "5000",
      currency: "USD",
      approverUserIds: [people.priya.id],
      active: false,
    },
    {
      recordType: "inventory_adjustment",
      name: "Stock corrections",
      approverGroupIds: [group["Quality leads"]],
      requiredCount: 1,
      active: false,
    },
  ];
  for (const body of POLICIES) {
    if (policies.some((entry) => entry.name === body.name)) continue;
    await press
      .call("POST", `/workspace/${id}/approval-policies`, body)
      .catch((error) =>
        console.warn(`  policy ${body.name}: ${error.message.slice(0, 200)}`),
      );
  }

  // ---------------------------------------------------------- automation
  const rules = listOf(await press.get(`/workspace-automation/${id}`));
  const RULES = [
    {
      name: "Tell the quality leads about every NCR",
      trigger: { type: "quality_issue_created" },
      actions: [
        {
          type: "notify",
          userIds: [people.priya.id],
          message: "{{record.number}}: {{record.title}}",
        },
        { type: "set_task_due_date", offsetDays: 5 },
      ],
    },
    {
      name: "Machine down: call maintenance",
      trigger: { type: "maintenance_order_down" },
      actions: [
        { type: "assign_task", userIds: [people.theo.id] },
        { type: "set_task_priority", priority: "urgent" },
      ],
    },
    {
      name: "Follow up after a service job",
      trigger: { type: "service_job_completed" },
      actions: [
        {
          type: "create_task",
          projectId: project("Field service").id,
          title: "Call the customer about {{record.number}}",
          dueInDays: 3,
        },
      ],
    },
    {
      name: "Critical NCR: call, then check again",
      trigger: { type: "quality_issue_created" },
      flow: {
        start: "urgent",
        nodes: [
          {
            kind: "condition",
            id: "urgent",
            condition: {
              type: "task_priority_is",
              priorities: ["urgent", "high"],
            },
            yes: "tell",
            no: "due",
          },
          {
            kind: "action",
            id: "tell",
            action: {
              type: "notify",
              userIds: [people.priya.id],
              message: "Please look at {{record.number}} today.",
            },
            next: "wait",
          },
          { kind: "wait", id: "wait", minutes: 1440, next: "check" },
          {
            kind: "action",
            id: "check",
            action: {
              type: "create_task",
              projectId: project("Production").id,
              title: "Check {{record.number}} again",
              dueInDays: 1,
            },
          },
          {
            kind: "action",
            id: "due",
            action: { type: "set_task_due_date", offsetDays: 7 },
          },
        ],
      },
    },
  ];
  for (const body of RULES) {
    if (rules.some((entry) => entry.name === body.name)) continue;
    await press.call("POST", `/workspace-automation/${id}`, body);
  }

  // --------------------------------------------- the checklist's owners
  const { sections } = await press.get(`/workspace/${id}/implementation`);
  const steps = sections.flatMap((section) =>
    section.steps.map((step) => ({ ...step, section: section.key })),
  );
  if (!steps.some((step) => step.dueOn)) {
    const open = steps.filter((step) => !step.done);
    for (const [index, ownerId] of [
      people.priya.id,
      people.jonas.id,
    ].entries()) {
      if (!open[index]) continue;
      await press.call("PUT", `/workspace/${id}/implementation/plan`, {
        sectionKey: open[index].section,
        stepKey: open[index].key,
        ownerId,
        dueOn: day(6 + index * 6),
      });
    }
  }

  // ---------------------------------- apps that connect to the workspace
  const extensions = listOf(await press.get(`/workspace/${id}/extensions`));
  for (const body of [
    {
      name: "Shift report",
      url: "https://apps.studionorth.example/shift-report",
      placement: "project_tab",
    },
    {
      name: "Print work card",
      url: "https://apps.studionorth.example/work-card",
      placement: "task_button",
      permission: "task:update",
    },
  ]) {
    if (extensions.some((entry) => entry.name === body.name)) continue;
    await press.call("POST", `/workspace/${id}/extensions`, body);
  }
  const apps = listOf(await press.get(`/workspace/${id}/oauth-apps`));
  for (const body of [
    {
      name: "Shift planner",
      redirectUris: ["https://shifts.studionorth.example/oauth/callback"],
      allowWrite: true,
    },
    {
      name: "Board on the canteen screen",
      redirectUris: ["https://screens.studionorth.example/callback"],
    },
  ]) {
    if (apps.some((entry) => entry.name === body.name)) continue;
    await press.call("POST", `/workspace/${id}/oauth-apps`, body);
  }
  const { domains = [] } = await press
    .get(`/workspace/${id}/domains`)
    .then((answer) => ({ domains: listOf(answer) }));
  if (!domains.some((entry) => entry.domain === "studionorth.example")) {
    await press
      .call("POST", `/workspace/${id}/domains`, {
        domain: "studionorth.example",
      })
      .catch((error) =>
        console.warn(`  domain: ${error.message.slice(0, 200)}`),
      );
  }

  // ------------------------------------------------ AI skills and memory
  const skills = listOf(await press.get("/ai/skills", { workspaceId: id }));
  for (const body of [
    {
      name: "Release notes",
      description: "Turns finished tasks into notes for customers.",
      prompt:
        "Write release notes from the tasks I name. Group them under New, Better and Fixed. One line each, no task numbers.",
      shared: true,
    },
    {
      name: "Shift handover",
      description: "What the next shift must know.",
      prompt:
        "Sum up what is running, what stopped and what is short. Keep it under eight lines.",
      shared: true,
    },
    {
      name: "My weekly update",
      prompt: "List what I finished this week and what I plan next week.",
      shared: false,
    },
  ]) {
    if (skills.some((entry) => entry.name === body.name)) continue;
    await press.call("POST", "/ai/skills", { workspaceId: id, ...body });
  }
  const notes = listOf(await press.get("/ai/memory", { workspaceId: id }));
  if (notes.length === 0) {
    for (const body of [
      {
        scope: "workspace",
        content: "We write dates as day month year and use metric units.",
      },
      {
        scope: "project",
        projectId: project("Website relaunch").id,
        content: "The relaunch goes live on a Tuesday, never on a Friday.",
      },
      { scope: "user", content: "Answer me in short bullet points." },
    ]) {
      await press.call("POST", "/ai/memory", { workspaceId: id, ...body });
    }
  }
  const backups = listOf(
    await press.get("/workspace-backup", { workspaceId: id }).catch(() => []),
  );
  if (backups.length === 0) {
    await press.call("POST", "/workspace-backup", {
      workspaceId: id,
      includeFiles: true,
    });
  }
}
