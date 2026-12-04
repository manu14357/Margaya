/**
 * Screenshots for the approvals guide
 * (apps/docs/core/functional/approvals.mdx): the request form, an approval
 * record waiting for the press user, card badges, the project's Approvals
 * and locking settings, reopening a locked task and Your work > Approvals.
 *
 * LOCAL DEVELOPMENT ONLY. ensureApprovalsDemo() creates a "Returns" project
 * in Studio North with a "Credit approved" column that needs approval, a
 * Cancelled column, Done and Cancelled locking their tasks, and six tasks
 * whose approval requests are made and decided by the demo people. It runs
 * the first time and reuses everything afterwards. The shots only open
 * dialogs and fill forms; they submit nothing.
 */

process.env.PRESS_API_URL ??= "http://127.0.0.1:1337";
process.env.PRESS_CLIENT_URL ??= "http://localhost:5173";
const { DEMO_USERS, DEMO_WORKSPACE, signIn } = await import(
  "../../press/seed-demo.mjs"
);

const RETURNS = { name: "Returns", slug: "RET", icon: "PackageOpen" };

/**
 * Tasks: [key, title, column slug, priority, description]. The approval
 * steps below give each its state.
 */
const TASKS = [
  [
    "housing",
    "Replace cracked housing on pump PX-200",
    "in-progress",
    "high",
    "Customer return RMA-1042. The housing cracked after three weeks; photos and the serial number are attached to the claim.",
  ],
  [
    "pallets",
    "Credit note for 12 damaged pallets",
    "credit-approved",
    "medium",
    "Pallets arrived crushed on delivery 88213. The carrier accepted the damage report.",
  ],
  [
    "gaskets",
    "Refund wrong-size gaskets on order 4471",
    "in-review",
    "medium",
    "We shipped 40 mm gaskets instead of 45 mm. The customer returned the full box unopened.",
  ],
  [
    "bearings",
    "Return 40 bearings to the supplier",
    "done",
    "low",
    "Lot B-2207 failed incoming inspection. Shipped back with the supplier's return number.",
  ],
  [
    "restock",
    "Restocking fee for an opened sensor kit",
    "to-do",
    "low",
    "The kit was opened but not used. Decide whether the 15% restocking fee applies.",
  ],
  [
    "motor",
    "Swap faulty conveyor motor under warranty",
    "to-do",
    "urgent",
    "Motor M-310 stops under load. The supplier offers a swap if we confirm the fault.",
  ],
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

async function ensureApprovalsDemo() {
  const s = {};
  for (const key of ["press", "priya", "jonas", "theo", "sofia"]) {
    s[key] = await signIn(DEMO_USERS[key]);
  }
  const press = s.press;
  const workspace = (await press.get("/auth/organization/list")).find(
    (w) => w.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const workspaceId = workspace.id;
  for (const session of Object.values(s)) {
    await session.call("POST", "/auth/organization/set-active", {
      organizationId: workspaceId,
    });
  }

  const projects = await press.get("/project", {
    workspaceId,
    includeArchived: "true",
  });
  let project = projects.find(
    (p) => p.slug.toLowerCase() === RETURNS.slug.toLowerCase(),
  );
  project ??= await press.call("POST", "/project", {
    ...RETURNS,
    workspaceId,
  });
  const projectId = project.id;

  // Columns: To Do, In Progress, In Review, Credit approved, Done, Cancelled.
  let columns = await press.get(`/column/${projectId}`);
  if (!columns.some((c) => c.name === "Credit approved")) {
    await press.call("POST", `/column/${projectId}`, {
      name: "Credit approved",
      group: "started",
    });
  }
  if (!columns.some((c) => c.group === "cancelled")) {
    await press.call("POST", `/column/${projectId}`, {
      name: "Cancelled",
      group: "cancelled",
    });
  }
  columns = await press.get(`/column/${projectId}`);
  const order = [
    "to-do",
    "in-progress",
    "in-review",
    "credit-approved",
    "done",
    "cancelled",
  ];
  const rank = (c) => {
    const at = order.indexOf(c.slug);
    return at === -1 ? (c.group === "cancelled" ? 5 : 2.5) : at;
  };
  const sorted = [...columns].sort((a, b) => rank(a) - rank(b));
  if (sorted.some((c, i) => c.id !== columns[i]?.id)) {
    await press.call("PUT", `/column/reorder/${projectId}`, {
      columns: sorted.map((c, position) => ({ id: c.id, position })),
    });
  }
  const backlog = columns.find((c) => c.group === "backlog");
  if (backlog) {
    // A new project has no Backlog, but keep the board to six columns.
    await press.request("DELETE", `/column/${backlog.id}`);
  }

  const existing = await listTasks(press, projectId);
  const tasks = {};
  for (const [key, title, status, priority, description] of TASKS) {
    let task = existing.find((t) => t.title === title);
    if (!task) {
      // Tasks start outside the approval and lock columns; they move there
      // once their approvals are in place.
      task = await press.call("POST", `/task/${projectId}`, {
        title,
        description,
        priority,
        status:
          status === "credit-approved" || status === "done"
            ? "in-review"
            : status,
        assigneeIds: [],
      });
    }
    tasks[key] = task;
  }

  const read = (taskId) => press.get(`/task-approval/task/${taskId}`);
  const request = (who, taskId, body) =>
    s[who].call("POST", `/task-approval/task/${taskId}`, body);
  const decide = async (who, taskId, decision, comment) => {
    const record = await s[who].get(`/task-approval/task/${taskId}`);
    await s[who].call("POST", `/task-approval/task/${taskId}/decision`, {
      requestId: record.current.id,
      decision,
      ...(comment ? { comment } : {}),
      expectedFingerprint: record.fingerprint,
    });
  };

  // Waiting for the press user after Jonas approved (everyone must approve).
  if ((await read(tasks.housing.id)).state === "none") {
    await request("sofia", tasks.housing.id, {
      approverIds: [s.jonas.id, press.id],
      reason:
        "Check the photos and confirm the crack is a warranty case before we ship a new housing.",
    });
    await decide(
      "jonas",
      tasks.housing.id,
      "approved",
      "Photos match the claim. The housing is still under warranty.",
    );
  }
  // Waiting for the press user too, so Your work lists two.
  if ((await read(tasks.motor.id)).state === "none") {
    await request("theo", tasks.motor.id, {
      approverIds: [press.id, s.priya.id],
      requiredCount: 1,
      reason:
        "Approve the warranty swap so the supplier ships the motor today.",
    });
  }
  // Approved, then moved into the column that needs approval.
  if ((await read(tasks.pallets.id)).state === "none") {
    await request("press", tasks.pallets.id, {
      approverIds: [s.priya.id],
      reason: "Confirm the credit amount matches the carrier's damage report.",
    });
    await decide("priya", tasks.pallets.id, "approved", "Amount checked.");
  }
  // Approved, then changed.
  if ((await read(tasks.gaskets.id)).state === "none") {
    await request("press", tasks.gaskets.id, {
      approverIds: [s.priya.id],
      reason: "Approve the full refund for the returned box.",
    });
    await decide("priya", tasks.gaskets.id, "approved");
    await press.call("PUT", `/task/description/${tasks.gaskets.id}`, {
      description:
        "We shipped 40 mm gaskets instead of 45 mm. The customer returned the full box unopened. Add the return shipping cost to the refund.",
    });
  }

  // Credit approved needs approval; Done and Cancelled lock their tasks.
  const settings = await press.get(
    `/task-approval/project/${projectId}/settings`,
  );
  const wanted = settings.columns.map((c) => ({
    columnId: c.id,
    requiresApproval: c.slug === "credit-approved",
    locksTasks: c.group === "completed" || c.group === "cancelled",
  }));
  if (
    settings.columns.some((c, i) => {
      const w = wanted[i];
      return (
        c.requiresApproval !== w.requiresApproval ||
        c.locksTasks !== w.locksTasks
      );
    })
  ) {
    await press.call("PUT", `/task-approval/project/${projectId}/settings`, {
      columns: wanted,
    });
  }

  for (const [key, , status] of TASKS) {
    const task = (await listTasks(press, projectId)).find(
      (t) => t.id === tasks[key].id,
    );
    if (task && task.status !== status) {
      await press.call("PUT", `/task/status/${task.id}`, { status });
    }
  }

  return {
    projectId,
    tasks: Object.fromEntries(
      Object.entries(tasks).map(([key, task]) => [key, task.id]),
    ),
  };
}

export const demo = await ensureApprovalsDemo();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const board = (seed, query = "") =>
  `${ws(seed)}/project/${demo.projectId}/board${query}`;
const DIALOG = {
  selector: "[role=dialog]:has-text('Approval record')",
  pad: 0,
};

/** Opens the task's Approval row in its properties. */
async function openApproval(page) {
  const row = page.getByRole("button", { name: /^Approval: / }).first();
  await row.waitFor({ state: "visible", timeout: 60_000 });
  await row.click();
  await page
    .getByRole("dialog", { name: "Approval record" })
    .waitFor({ state: "visible", timeout: 60_000 });
  await page.waitForTimeout(500);
}

const shots = [
  {
    name: "approvals/request-dialog",
    url: (seed) => board(seed, `?taskId=${demo.tasks.restock}`),
    ready: "Restocking fee for an opened sensor kit",
    viewport: { width: 1440, height: 1000 },
    prepare: async (page) => {
      await openApproval(page);
      const dialog = page.getByRole("dialog", { name: "Approval record" });
      for (const name of ["Priya Raman", "Jonas Weber"]) {
        await dialog.getByText(name, { exact: true }).first().click();
      }
      await dialog.getByRole("combobox").first().click();
      await page.getByRole("option", { name: "Any 1 of them" }).click();
      await dialog
        .getByPlaceholder("What should the approvers check?")
        .fill(
          "Check the kit photos and confirm the 15% restocking fee applies.",
        );
    },
    clip: DIALOG,
  },
  {
    name: "approvals/panel",
    url: (seed) => board(seed, `?taskId=${demo.tasks.housing}`),
    ready: "Replace cracked housing on pump PX-200",
    prepare: async (page) => {
      await openApproval(page);
      await page
        .getByRole("dialog", { name: "Approval record" })
        .getByRole("button", { name: "Approve", exact: true })
        .waitFor({ state: "visible" });
    },
    clip: DIALOG,
  },
  {
    name: "approvals/card-badges",
    url: (seed) => board(seed),
    ready: "Refund wrong-size gaskets on order 4471",
    viewport: { width: 1440, height: 400 },
    prepare: async (page) => {
      await page
        .getByText("Changed since approval")
        .first()
        .waitFor({ state: "visible", timeout: 60_000 });
      // Scroll To Do out of view, so In Progress to Done fill the picture.
      await page
        .locator("main")
        .getByText("In Progress", { exact: true })
        .first()
        .evaluate((node) => {
          let scroller = node.parentElement;
          while (scroller && scroller.scrollWidth <= scroller.clientWidth) {
            scroller = scroller.parentElement;
          }
          if (!scroller) return;
          const left =
            node.getBoundingClientRect().left -
            scroller.getBoundingClientRect().left;
          // Keep the column's own padding and card shadow in view.
          scroller.scrollLeft += left - 28;
        });
      await page.waitForTimeout(400);
    },
    clip: { selector: "main", pad: 0 },
  },
  {
    name: "approvals/settings",
    url: () => `/dashboard/settings/projects/${demo.projectId}/workflow`,
    ready: "Approvals and locking",
    viewport: { width: 1440, height: 1400 },
    prepare: async (page) => {
      await page
        .getByRole("heading", { name: "Approvals and locking" })
        .first()
        .scrollIntoViewIfNeeded();
    },
    clip: {
      selector:
        'xpath=//*[self::h2 or self::h3][normalize-space()="Approvals and locking"]/ancestor::section[1]',
      pad: 16,
    },
  },
  {
    name: "approvals/locked-task-reopen",
    url: (seed) => board(seed, `?taskId=${demo.tasks.bearings}`),
    ready: "Return 40 bearings to the supplier",
    viewport: { width: 1440, height: 1000 },
    prepare: async (page) => {
      await openApproval(page);
      const dialog = page.getByRole("dialog", { name: "Approval record" });
      await dialog.getByRole("button", { name: "Reopen task" }).click();
      await dialog.getByRole("combobox").first().click();
      await page.getByRole("option", { name: "To Do" }).click();
      await dialog
        .getByPlaceholder("The reason is kept in the task's history.")
        .fill("The supplier sent the credit for the wrong lot. Recount first.");
    },
    clip: DIALOG,
  },
  {
    name: "approvals/my-work-tab",
    url: (seed) => `${ws(seed)}/my-work?tab=approvals`,
    ready: "Swap faulty conveyor motor under warranty",
    viewport: { width: 1440, height: 400 },
    clip: { selector: "main", pad: 0 },
  },
];

// Docs screenshots are light mode only.
export default shots.map((shot) => ({ themes: ["light"], ...shot }));
