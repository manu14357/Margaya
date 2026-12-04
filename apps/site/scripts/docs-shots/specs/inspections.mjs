/**
 * Screenshots for the inspections guide
 * (apps/docs/core/functional/inspections.mdx): the checklist editor, an
 * inspection being done on a phone, the sign-off dialog and the project's
 * list of results.
 *
 * LOCAL DEVELOPMENT ONLY. ensureLineDemo() adds a "Plant maintenance"
 * project to Studio North with inspections turned on, two checklists, a few
 * tasks with finished inspections (done as Theo and Sofia), one inspection the
 * press user has started, and a small asset and location register (imported
 * from CSV). It looks everything up first, so re-running reuses it. The
 * assets section (specs/assets.mjs) shares this seed.
 */

process.env.PRESS_API_URL ??= "http://127.0.0.1:1337";
process.env.PRESS_CLIENT_URL ??= "http://localhost:5173";
const { DEMO_USERS, DEMO_WORKSPACE, signIn } = await import(
  "../../press/seed-demo.mjs"
);

const PROJECT = { name: "Plant maintenance", slug: "MNT", icon: "Wrench" };

const FORKLIFT = {
  name: "Forklift pre-shift check",
  description: "Before the first lift of every shift.",
  passScore: 100,
  followUpMode: "manual",
  followUpDueDays: 2,
  sections: [
    {
      title: "Walk-around",
      items: [
        {
          kind: "pass_fail",
          label: "Tyres and wheels: no cuts, chunks missing or loose nuts",
          required: true,
          photoOnFail: true,
        },
        {
          kind: "pass_fail",
          label: "Forks and chains: no cracks or bends, chains lubricated",
          required: true,
          critical: true,
        },
        {
          kind: "pass_fail",
          label: "No hydraulic or oil leaks under the truck",
          required: true,
          photoOnFail: true,
        },
      ],
    },
    {
      title: "Running checks",
      items: [
        {
          kind: "pass_fail",
          label: "Service and parking brakes hold",
          required: true,
          critical: true,
        },
        {
          kind: "pass_fail",
          label: "Horn, lights and reversing alarm work",
          required: true,
        },
        {
          kind: "number",
          label: "Battery charge",
          required: true,
          min: 30,
          max: 100,
          unit: "%",
          help: "Read it from the dashboard display.",
        },
        { kind: "text", label: "Hour meter reading" },
      ],
    },
  ],
};

const PRESS_WALK = {
  name: "Press safety walk",
  description: "Weekly walk of each press on Line 2.",
  passScore: 80,
  followUpMode: "auto",
  sections: [
    {
      title: "Guarding",
      items: [
        {
          kind: "pass_fail",
          label: "Light curtain stops the ram when broken",
          required: true,
          critical: true,
        },
        {
          kind: "pass_fail",
          label: "Interlocked guard doors close and latch",
          required: true,
        },
      ],
    },
    {
      title: "Housekeeping",
      items: [
        {
          kind: "pass_fail",
          label: "Floor around the press clear of scrap and oil",
          required: true,
        },
        { kind: "pass_fail", label: "Emergency stop buttons unobstructed" },
      ],
    },
  ],
};

/** code,name,kind,parent_code,status,external_ref,notes */
const REGISTER_CSV = `code,name,kind,parent_code,status,external_ref,notes
LDS,Leeds plant,location,,in_service,,
LDS-A,Assembly hall,location,LDS,in_service,,
LDS-A-L2,Line 2,location,LDS-A,in_service,,
LDS-W,Warehouse,location,LDS,in_service,,
DK-01,Dock door 1,location,LDS-W,in_service,,
DK-02,Dock door 2,location,LDS-W,in_service,,
CS-01,Cold store,location,LDS-W,in_service,,Kept at 2 to 4 °C.
PR-04,Press 4,asset,LDS-A-L2,in_service,EQ-10042,250 t servo press.
PR-05,Press 5,asset,LDS-A-L2,out_of_service,EQ-10043,Waiting for a new clutch.
CV-12,Conveyor C12,asset,LDS-A-L2,in_service,EQ-10077,
FL-03,Forklift FL-03,asset,LDS-W,in_service,EQ-20003,
FL-05,Forklift FL-05,asset,LDS-W,in_service,EQ-20005,
CMP-1,Compressor 1,asset,LDS-A,retired,EQ-10011,Replaced by Compressor 2.
`;

const FL03_PROPERTIES = [
  { key: "Make", value: "Northfield Lift" },
  { key: "Model", value: "NL 25 electric" },
  { key: "Serial number", value: "NL25-0457-2291" },
  { key: "Capacity", value: "2,500 kg" },
];

/**
 * Tasks: [key, title, status, priority, assignee, assetCodes]. The runs below
 * point at them by key.
 */
const TASKS = [
  [
    "fl03",
    "Pre-shift check: Forklift FL-03",
    "in-progress",
    "medium",
    "theo",
    ["FL-03"],
  ],
  [
    "fl05",
    "Pre-shift check: Forklift FL-05",
    "to-do",
    "medium",
    "press",
    ["FL-05"],
  ],
  [
    "night",
    "Night shift check: Forklift FL-05",
    "to-do",
    "medium",
    "press",
    ["FL-05"],
  ],
  ["pr04", "Weekly safety walk: Press 4", "done", "medium", "sofia", ["PR-04"]],
  ["pr05", "Weekly safety walk: Press 5", "done", "medium", "sofia", ["PR-05"]],
  [
    "alarm",
    "Fix the reversing alarm on FL-03",
    "to-do",
    "high",
    "jonas",
    ["FL-03"],
  ],
  [
    "tyre",
    "Replace the left rear tyre on FL-03",
    "done",
    "medium",
    "jonas",
    ["FL-03"],
  ],
  [
    "clutch",
    "Fit the new clutch on Press 5",
    "in-progress",
    "high",
    "jonas",
    ["PR-05"],
  ],
  ["dock", "Dock door 2 seal is torn", "to-do", "low", null, ["DK-02"]],
];

const asList = (body, key) =>
  Array.isArray(body) ? body : (body?.[key] ?? body?.items ?? []);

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

/** Item ids of a checklist, in order. */
const itemIds = (checklist) =>
  checklist.sections.flatMap((section) => section.items.map((i) => i.id));

let cached = null;

/** Seeds (or reuses) the maintenance project, its checklists, runs and register. */
export async function ensureLineDemo() {
  if (cached) return cached;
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

  // ------------------------------------------------------------ register
  let register = asList(
    await press.get(`/asset-register/workspace/${workspaceId}`, { limit: 200 }),
    "items",
  );
  if (!register.some((item) => item.code === "CMP-1")) {
    await press.call(
      "POST",
      `/asset-register/workspace/${workspaceId}/import`,
      {
        csv: REGISTER_CSV,
      },
    );
    register = asList(
      await press.get(`/asset-register/workspace/${workspaceId}`, {
        limit: 200,
      }),
      "items",
    );
  }
  const asset = (code) => {
    const found = register.find((item) => item.code === code);
    if (!found) throw new Error(`register item ${code} missing`);
    return found;
  };
  if (!(asset("FL-03").properties ?? []).length) {
    await press.call("PATCH", `/asset-register/${asset("FL-03").id}`, {
      properties: FL03_PROPERTIES,
    });
  }

  // ------------------------------------------------------------- project
  const projects = await press.get("/project", {
    workspaceId,
    includeArchived: "true",
  });
  let project = projects.find((p) => p.slug.toUpperCase() === PROJECT.slug);
  if (!project) {
    project = await press.call("POST", "/project", {
      name: PROJECT.name,
      workspaceId,
      icon: PROJECT.icon,
      slug: PROJECT.slug,
    });
  }
  if (project.name !== PROJECT.name) {
    // Earlier runs named it after Line 2, as another section's project is.
    await press.call("PUT", `/project/${project.id}`, {
      name: PROJECT.name,
      icon: project.icon ?? PROJECT.icon,
      slug: project.slug,
      description: project.description ?? "",
      isPublic: project.isPublic ?? false,
    });
  }
  if (!project.inspectionsEnabled) {
    await press.call("PATCH", `/project/${project.id}/features`, {
      inspectionsEnabled: true,
    });
  }

  // ---------------------------------------------------------- checklists
  const checklistsBody = await press.get(
    `/inspection/project/${project.id}/checklists`,
  );
  const checklists = asList(checklistsBody, "checklists");
  const ensureChecklist = async (spec) =>
    checklists.find((c) => c.name === spec.name) ??
    (await press.call(
      "POST",
      `/inspection/project/${project.id}/checklists`,
      spec,
    ));
  const forklift = await ensureChecklist(FORKLIFT);
  const walk = await ensureChecklist(PRESS_WALK);

  // --------------------------------------------------------------- tasks
  const existing = await listTasks(press, project.id);
  const tasks = {};
  for (const [key, title, status, priority, who, codes] of TASKS) {
    let task = existing.find((t) => t.title === title);
    if (!task) {
      task = await press.call("POST", `/task/${project.id}`, {
        title,
        description: "",
        priority,
        status,
        assigneeIds: who ? [s[who].id] : [],
      });
      await press.call("PUT", `/asset-register/task/${task.id}`, {
        assetIds: codes.map((code) => asset(code).id),
      });
    }
    tasks[key] = { id: task.id, number: task.number, title };
  }

  // ---------------------------------------------------------------- runs
  const runsOf = async (taskKey) =>
    asList(await press.get(`/inspection/task/${tasks[taskKey].id}`), "runs");
  const record = async (who, taskKey, checklist, assetCode, answers) => {
    const ids = itemIds(checklist);
    return s[who].call("POST", `/inspection/task/${tasks[taskKey].id}/record`, {
      checklistId: checklist.id,
      assetId: asset(assetCode).id,
      answers: answers.map((answer, index) => ({
        itemId: ids[index],
        ...answer,
      })),
      statement: "I carried out this inspection and the answers are accurate.",
    });
  };
  const pass = { result: "pass" };

  if ((await runsOf("pr04")).length === 0) {
    await record("sofia", "pr04", walk, "PR-04", [pass, pass, pass, pass]);
  }
  if ((await runsOf("pr05")).length === 0) {
    await record("sofia", "pr05", walk, "PR-05", [
      pass,
      pass,
      {
        result: "fail",
        comment: "Oil film on the floor at the back of the press.",
      },
      pass,
    ]);
  }
  if ((await runsOf("fl03")).length === 0) {
    const run = await record("theo", "fl03", forklift, "FL-03", [
      pass,
      pass,
      pass,
      pass,
      {
        result: "fail",
        comment: "Reversing alarm is silent; horn and lights are fine.",
      },
      { numberValue: 82 },
      { textValue: "4,182 h" },
    ]);
    // One-tap follow-up for the failed alarm, so the run links to a task.
    const alarmItem = itemIds(forklift)[4];
    await s.theo
      .request(
        "POST",
        `/inspection/run/${run.id ?? run.run?.id}/items/${alarmItem}/follow-up`,
        {},
      )
      .catch(() => {});
  }
  // The press user's own inspection, started and half answered.
  let mine = (await runsOf("fl05")).find((r) => r.status !== "completed");
  if (!mine) {
    mine = await press.call("POST", `/inspection/task/${tasks.fl05.id}`, {
      checklistId: forklift.id,
      start: true,
      assetId: asset("FL-05").id,
    });
    const ids = itemIds(forklift);
    const runId = mine.id ?? mine.run?.id;
    await press.call("PUT", `/inspection/run/${runId}/items/${ids[0]}`, {
      result: "pass",
    });
    await press.call("PUT", `/inspection/run/${runId}/items/${ids[1]}`, {
      result: "pass",
    });
    await press.call("PUT", `/inspection/run/${runId}/items/${ids[2]}`, {
      result: "fail",
      comment: "Drip under the mast cylinder.",
    });
    mine = { id: runId };
  }

  // Another of the press user's inspections, answered and ready to sign off.
  let ready = (await runsOf("night")).find((r) => r.status !== "completed");
  if (!ready) {
    const created = await press.call(
      "POST",
      `/inspection/task/${tasks.night.id}`,
      { checklistId: forklift.id, start: true, assetId: asset("FL-05").id },
    );
    const runId = created.id ?? created.run?.id;
    const ids = itemIds(forklift);
    const answers = [
      pass,
      pass,
      pass,
      pass,
      pass,
      { numberValue: 76 },
      { textValue: "3,910 h" },
    ];
    for (const [index, answer] of answers.entries()) {
      await press.call(
        "PUT",
        `/inspection/run/${runId}/items/${ids[index]}`,
        answer,
      );
    }
    ready = { id: runId };
  }

  cached = {
    workspaceId,
    project: { id: project.id, slug: project.slug },
    checklists: { forklift: forklift.id, walk: walk.id },
    tasks,
    assets: Object.fromEntries(register.map((item) => [item.code, item.id])),
    runs: {
      fl05: mine.id,
      ready: ready.id,
      fl03: (await runsOf("fl03"))[0]?.id,
    },
  };
  return cached;
}

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;

/** Settings pages follow the session's active workspace; make it Studio North. */
async function activateStudioNorth(page, seed) {
  await page
    .context()
    .request.post(
      `${process.env.PRESS_API_URL}/api/auth/organization/set-active`,
      {
        data: { organizationId: seed.workspace.id },
        headers: { Origin: process.env.PRESS_CLIENT_URL },
      },
    );
}
const DIALOG = { selector: "[role=dialog]", pad: 0 };
const PHONE = { width: 390, height: 844 };

// capture.mjs calls url(seed) synchronously and the urls need the seeded
// ids, so the seed runs when the spec loads.
const demo = await ensureLineDemo();

const shots = [
  {
    name: "inspections/checklist-editor",
    url: () => `/dashboard/settings/projects/${demo.project.id}/inspections`,
    before: activateStudioNorth,
    ready: "Forklift pre-shift check",
    viewport: { width: 1440, height: 1000 },
    prepare: async (page) => {
      await page
        .getByRole("button", { name: "Edit Forklift pre-shift check" })
        .first()
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor({ state: "visible" });
      await dialog
        .getByText("Battery charge")
        .first()
        .waitFor()
        .catch(() => {});
    },
    clip: DIALOG,
  },
  {
    name: "inspections/checklists",
    url: () => `/dashboard/settings/projects/${demo.project.id}/inspections`,
    before: activateStudioNorth,
    ready: "Forklift pre-shift check",
    clip: { x: 312, y: 0, width: 1128, height: 340 },
  },
  {
    name: "inspections/run-phone",
    url: (seed) =>
      `${ws(seed)}/project/${demo.project.id}/inspections/${demo.runs.fl05}`,
    ready: "Forklift pre-shift check",
    viewport: PHONE,
    // Scrolled so the second item sits under the sticky progress bar and
    // the failed third item, which asks for a photo, shows below it.
    prepare: async (page) => {
      const item = page
        .getByText("Forks and chains: no cracks or bends, chains lubricated")
        .first();
      await item.scrollIntoViewIfNeeded();
      await item.evaluate((node) => {
        const top = node.getBoundingClientRect().top;
        const scroller =
          node.closest("[data-slot=scroll-area-viewport]") ??
          document.scrollingElement;
        let parent = node.parentElement;
        while (parent && parent !== document.body) {
          const style = getComputedStyle(parent);
          if (
            /(auto|scroll)/.test(style.overflowY) &&
            parent.scrollHeight > parent.clientHeight
          )
            break;
          parent = parent.parentElement;
        }
        const target = parent && parent !== document.body ? parent : scroller;
        target.scrollBy(0, top - 175);
      });
    },
  },
  {
    name: "inspections/sign-off",
    url: (seed) =>
      `${ws(seed)}/project/${demo.project.id}/inspections/${demo.runs.ready}`,
    ready: "Forklift pre-shift check",
    prepare: async (page) => {
      await page.getByRole("button", { name: "Finish" }).last().click();
      await page
        .getByRole("dialog")
        .getByText("Sign off")
        .first()
        .waitFor({ state: "visible" });
    },
    clip: DIALOG,
  },
  {
    name: "inspections/completed-run",
    url: (seed) =>
      `${ws(seed)}/project/${demo.project.id}/inspections/${demo.runs.fl03}`,
    ready: "Forklift pre-shift check",
    viewport: { width: 1440, height: 1100 },
  },
  {
    name: "inspections/results-list",
    url: (seed) => `${ws(seed)}/project/${demo.project.id}/inspections`,
    ready: "Fail rate",
  },
  {
    name: "inspections/task-panel",
    url: (seed) =>
      `${ws(seed)}/project/${demo.project.id}/board?taskId=${demo.tasks.fl03.id}`,
    ready: "Pre-shift check: Forklift FL-03",
    prepare: async (page) => {
      const panel = page
        .getByRole("dialog")
        .getByText("Forklift pre-shift check")
        .first();
      await panel.waitFor({ state: "visible", timeout: 60_000 });
      await panel.scrollIntoViewIfNeeded();
      await panel.evaluate((node) => {
        let parent = node.parentElement;
        while (parent && parent !== document.body) {
          const style = getComputedStyle(parent);
          if (
            /(auto|scroll)/.test(style.overflowY) &&
            parent.scrollHeight > parent.clientHeight
          ) {
            parent.scrollBy(0, node.getBoundingClientRect().top - 360);
            return;
          }
          parent = parent.parentElement;
        }
      });
    },
    clip: { selector: "[role=dialog]", pad: 0 },
  },
];

// Docs screenshots are light mode only.
export default shots.map((shot) => ({ themes: ["light"], ...shot }));
