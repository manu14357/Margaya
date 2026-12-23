// The other projects: the customer app with a public board, the CP-300 pump
// launch, facilities requests, hiring (restricted), plus an archived project
// and one in the trash.

import { Session } from "../lib/client.mjs";
import { at, day, workOffset } from "../lib/dates.mjs";
import {
  makeComments,
  makeCycle,
  makeHistory,
  makeModule,
  makeProject,
  makeTasks,
} from "../lib/work.mjs";

export const title = "Other projects";

const ALL_ON = {
  cyclesEnabled: true,
  modulesEnabled: true,
  viewsEnabled: true,
  pagesEnabled: true,
  whiteboardsEnabled: true,
  intakeEnabled: true,
  timeTrackingEnabled: true,
  updatesEnabled: true,
};

export async function run(ctx) {
  await customerApp(ctx);
  await pumpLaunch(ctx);
  await facilities(ctx);
  await hiring(ctx);
  await oldProjects(ctx);
}

async function customerApp(ctx) {
  await makeProject(ctx, "app", {
    name: "Customer app",
    slug: "APP",
    icon: "Smartphone",
    description:
      "Customers read the state of their pumps and ask for service. Our public board shows what is coming.",
    lead: "daniel",
    backlog: true,
    features: { ...ALL_ON, cyclesEnabled: false },
  });

  // Rules first, so the tasks below give them something to do.
  await ctx.scene("app.fields", async (s) => {
    const { id: projectId } = ctx.need("project.app");
    const made = {};
    for (const [key, field] of [
      [
        "platform",
        {
          name: "Platform",
          type: "dropdown",
          options: ["Android", "iOS", "Web"],
        },
      ],
      ["reports", { name: "Reports", type: "number" }],
      ["version", { name: "Found in version", type: "text" }],
      ["seen", { name: "Last seen", type: "date" }],
      ["tester", { name: "Tester", type: "person" }],
      ["logs", { name: "Logs attached", type: "boolean" }],
    ]) {
      made[key] = (
        await s.post("daniel", "/custom-field", { projectId, ...field })
      ).id;
    }
    return made;
  });
  const field = (values) => {
    const ids = ctx.find("app.fields");
    if (!ids) return undefined;
    return Object.entries(values).map(([key, value]) => ({
      fieldId: ids[key],
      value: String(value),
    }));
  };

  await ctx.scene("app.rules", async (s) => {
    const { id: projectId, columns } = ctx.need("project.app");
    await s.post("daniel", `/automation-rule/${projectId}`, {
      name: "Bugs are always high priority",
      trigger: { type: "label_added", labels: ["Bug"] },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "priority",
            op: "is",
            values: ["no-priority", "low", "medium"],
          },
        ],
      },
      actions: [
        { type: "set_priority", priority: "high" },
        {
          type: "add_comment",
          template: "Marked as high priority because it is a bug.",
        },
      ],
    });
    await s.post("daniel", `/automation-rule/${projectId}`, {
      name: "Tell the lead about urgent work",
      trigger: { type: "priority_changed", to: ["urgent"] },
      conditions: null,
      actions: [
        {
          type: "notify",
          roles: ["lead"],
          message: "An urgent task needs a look.",
        },
      ],
    });
    await s.post("daniel", `/automation-rule/${projectId}`, {
      name: "Friday clean-up of finished work",
      enabled: false,
      trigger: {
        type: "schedule",
        repeat: "weekly",
        time: "16:00",
        days: [5],
        target: "tasks",
      },
      conditions: {
        op: "and",
        conditions: [
          { field: "status", op: "is", columnIds: [columns["in-review"]] },
        ],
      },
      actions: [
        {
          type: "add_comment",
          template: "Still in review at the end of the week.",
        },
      ],
    });
  });

  await makeHistory(ctx, "app", [
    [
      "Sign in with a code from the machine plate",
      "daniel",
      -60,
      -58,
      -51,
      "High",
      "App",
    ],
    ["List of my pumps", "daniel", -56, -50, -44, "High", "App"],
    [
      "Push message when service is booked",
      "nina",
      -50,
      -43,
      -39,
      "Medium",
      "App",
    ],
    [
      "App loses the login after an update",
      "daniel",
      -44,
      -41,
      -38,
      "Urgent",
      "Bug",
    ],
    [
      "Pump page with running hours",
      "nina",
      -42,
      -37,
      -30,
      "High",
      "App,Design",
    ],
    [
      "Text too small on old phones",
      "nina",
      -33,
      -30,
      -27,
      "Medium",
      "Bug,Design",
    ],
    [
      "Send photos with a request",
      "daniel",
      -31,
      -26,
      -19,
      "High",
      "App,Customer",
    ],
    ["French texts", "nina", -28, -22, -16, "Low", "Documentation"],
    ["Crash on the settings page", "daniel", -20, -18, -15, "Urgent", "Bug"],
    ["Faster start of the app", "daniel", -18, -14, -9, "Medium", "App"],
    ["Show open invoices", "daniel", -16, -10, -5, "Medium", "App,Customer"],
  ]);

  const t = await makeTasks(ctx, "app", [
    [
      "scan",
      "Scan the serial number with the camera",
      "in-progress",
      "high",
      ["daniel"],
      ["app"],
      -4,
      workOffset(4),
      {
        fields: field({ platform: "Android", reports: 14 }),
        text: "Typing a serial number in a dark pump room is no fun. The camera should read the plate.",
      },
    ],
    [
      "crash",
      "App closes when the network drops",
      "in-progress",
      "medium",
      ["daniel"],
      ["bug"],
      -2,
      workOffset(1),
      {
        fields: field({
          platform: "iOS",
          reports: 6,
          version: "2.4.1",
          seen: day(-1),
          logs: true,
        }),
        text: "Happens in cellars. Open the pump list, turn the network off, pull to refresh.",
      },
    ],
    [
      "dates",
      "Service dates show one day early",
      "in-review",
      "medium",
      ["nina"],
      ["bug"],
      -3,
      0,
      { fields: field({ platform: "Web", reports: 3, version: "2.4.0" }) },
    ],
    [
      "share",
      "Share a pump with a colleague",
      "to-do",
      "medium",
      ["daniel"],
      ["app", "customer"],
      2,
      workOffset(9),
      {},
    ],
    [
      "report",
      "Monthly report as a file",
      "to-do",
      "low",
      ["omar"],
      ["customer"],
      5,
      workOffset(16),
      {},
    ],
    [
      "offline",
      "Read manuals without a network",
      "to-do",
      "high",
      ["nina"],
      ["app"],
      4,
      workOffset(12),
      {},
    ],
    [
      "alarms",
      "Alarm when the pressure is too low",
      "backlog",
      "high",
      [],
      ["customer"],
      null,
      null,
      {},
    ],
    [
      "watch",
      "Show the state on a smart watch",
      "backlog",
      "low",
      [],
      ["app"],
      null,
      null,
      {},
    ],
    [
      "invoice",
      "Pay an invoice in the app",
      "backlog",
      "no-priority",
      [],
      ["customer"],
      null,
      null,
      {},
    ],
    [
      "icons",
      "New icons for the pump types",
      "done",
      "low",
      ["sam"],
      ["design"],
      -6,
      -2,
      { by: "daniel" },
    ],
  ]);

  await makeModule(ctx, "app", {
    name: "Version 2.5",
    description: "Camera, manuals without a network and fewer surprises.",
    status: "in-progress",
    lead: "daniel",
    members: ["daniel", "nina"],
    start: -14,
    target: 18,
    tasks: ["scan", "crash", "dates", "offline"].map((key) => t[key]?.id),
  });
  await makeModule(ctx, "app", {
    name: "Version 2.4",
    description: "Photos, invoices and a faster start.",
    status: "completed",
    lead: "daniel",
    members: ["daniel", "nina"],
    start: -45,
    target: -5,
    tasks: [
      "Send photos with a request",
      "Faster start of the app",
      "Show open invoices",
    ].map((name) => ctx.find("history.app")?.[name]),
  });

  await makeComments(ctx, "app", [
    [
      t.crash?.id,
      "viktor",
      "Saw this twice at a customer yesterday. Log is attached to the request.",
    ],
    [
      t.crash?.id,
      "daniel",
      "Thanks {viktor}, that helps. It is the refresh, not the list.",
      { thumbs_up: ["viktor"] },
    ],
    [t.scan?.id, "marcus", "Alder Valley Water asked for this again today."],
    [t.dates?.id, "nina", "The time zone was missing. Please check, {daniel}."],
  ]);

  // The public board: votes, comments and requests from outside.
  await ctx.scene("app.board", async (s) => {
    const { id } = ctx.need("project.app");
    const board = await s.post("daniel", `/publication/project/${id}/publish`, {
      layouts: ["board", "list"],
      defaultLayout: "board",
      commentsEnabled: true,
      reactionsEnabled: true,
      votesEnabled: true,
      requestsEnabled: true,
      allowGuests: true,
      showAssignees: false,
      showBacklog: true,
    });
    const token = board.linkToken;
    await s.try("votes on the public board", async () => {
      for (const [who, key, value] of [
        ["marcus", "alarms", 1],
        ["ruth", "alarms", 1],
        ["viktor", "alarms", 1],
        ["elena", "scan", 1],
        ["marcus", "scan", 1],
        ["ruth", "watch", -1],
        ["grace", "offline", 1],
        ["viktor", "offline", 1],
      ]) {
        await s.put(who, `/public-board/${token}/tasks/${t[key].number}/vote`, {
          value,
        });
      }
    });
    await s.try("comments on the public board", async () => {
      await s.post(
        "sam",
        `/public-board/${token}/tasks/${t.alarms.number}/comments`,
        {
          content: "Yes please. We found an empty tank only the next morning.",
        },
      );
      await s.put(
        "ruth",
        `/public-board/${token}/tasks/${t.scan.number}/reactions/heart`,
      );
    });
    await s.try("requests on the public board", async () => {
      await s.post("sam", `/public-board/${token}/requests`, {
        title: "Dark colours for night shifts",
        description:
          "The white screen is very bright in the pump room at night.",
      });
      await s.post("ruth", `/public-board/${token}/requests`, {
        title: "Export the running hours",
        description: "A table for our yearly report would help.",
      });
    });
    return { token };
  });
}

async function pumpLaunch(ctx) {
  await makeProject(ctx, "npd", {
    name: "CP-300 pump launch",
    slug: "CP3",
    icon: "Rocket",
    description:
      "From the first drawing to the first hundred pumps: a stronger coolant pump for bigger machines.",
    lead: "maya",
    features: { ...ALL_ON, estimatesEnabled: false },
  });
  await makeHistory(ctx, "npd", [
    [
      "Market check with six customers",
      "marcus",
      -95,
      -92,
      -80,
      "High",
      "Customer,Research",
    ],
    ["Target cost for the pump", "omar", -90, -84, -76, "High", "Research"],
    ["First housing drawing", "nina", -84, -78, -62, "High", "Design"],
    ["Quotes for the casting", "ines", -70, -64, -50, "Medium", "Tooling"],
    ["Prototype housing", "amara", -60, -48, -36, "High", "Tooling"],
    ["Bench test of prototype 1", "hana", -44, -34, -26, "Urgent", "Research"],
    ["Change the impeller shape", "nina", -30, -25, -14, "High", "Design"],
  ]);
  const t = await makeTasks(ctx, "npd", [
    [
      "design",
      "Design freeze",
      "done",
      "high",
      ["nina"],
      ["design"],
      -12,
      -12,
      { milestone: true },
    ],
    [
      "test2",
      "Bench test of prototype 2",
      "in-progress",
      "urgent",
      ["hana", "nina"],
      ["research"],
      -6,
      workOffset(4),
      {
        text: "500 hours at 12 bar. Watch the seal temperature.\n\n- [x] Test bench set up\n- [x] First 200 hours\n- [ ] 500 hours\n- [ ] Report",
        sub: [
          [
            "test2-seal",
            "Measure the seal temperature every day",
            "in-progress",
            "high",
            ["hana"],
            [],
            -6,
            workOffset(4),
          ],
          [
            "test2-noise",
            "Noise at full speed",
            "done",
            "medium",
            ["nina"],
            [],
            -4,
            -2,
          ],
        ],
      },
    ],
    [
      "tool",
      "Casting tool for the housing",
      "in-progress",
      "high",
      ["ines"],
      ["tooling"],
      -20,
      workOffset(-2),
      {
        text: "The foundry promised the tool for last week. New date expected.",
      },
    ],
    [
      "cost",
      "Cost of the first series",
      "in-review",
      "high",
      ["omar", "tomas"],
      ["research"],
      -5,
      workOffset(2),
    ],
    [
      "safety",
      "Safety check and marking",
      "to-do",
      "high",
      ["hana"],
      ["safety"],
      workOffset(5),
      workOffset(16),
    ],
    [
      "manual",
      "Manual in four languages",
      "to-do",
      "medium",
      ["nina", "sam"],
      ["docs"],
      workOffset(6),
      workOffset(24),
    ],
    [
      "line",
      "Prepare the assembly line",
      "to-do",
      "high",
      ["maya", "amara"],
      ["tooling"],
      workOffset(12),
      workOffset(26),
    ],
    [
      "pilot",
      "Pilot series of 20 pumps",
      "to-do",
      "urgent",
      ["tomas"],
      [],
      workOffset(27),
      workOffset(40),
    ],
    [
      "fair",
      "Show the pump at the spring fair",
      "to-do",
      "medium",
      ["marcus"],
      ["customer"],
      workOffset(45),
      workOffset(48),
    ],
    [
      "release",
      "Ready to sell",
      "to-do",
      "urgent",
      ["elena"],
      [],
      workOffset(55),
      workOffset(55),
      { milestone: true },
    ],
  ]);
  const id = (key) => t[key]?.id;
  await ctx.scene("npd.guest", async (s) => {
    await s.post(
      "daniel",
      `/project/${ctx.need("project.npd").id}/access/members`,
      {
        userId: ctx.uid("sam"),
      },
    );
  });
  await ctx.scene("npd.relations", async (s) => {
    for (const [source, target] of [
      ["test2", "safety"],
      ["tool", "line"],
      ["safety", "pilot"],
      ["line", "pilot"],
      ["pilot", "release"],
      ["manual", "release"],
    ]) {
      await s.post("maya", "/task-relation", {
        sourceTaskId: id(source),
        targetTaskId: id(target),
        relationType: "blocks",
      });
    }
  });
  await makeCycle(ctx, "npd", {
    name: "Test and cost",
    description: "Know that it works and what it costs.",
    owner: "maya",
    start: -10,
    end: 11,
    tasks: ["test2", "test2-seal", "test2-noise", "tool", "cost"].map(id),
  });
  await makeModule(ctx, "npd", {
    name: "Pump",
    description: "Drawing, tests and approval of the pump itself.",
    status: "in-progress",
    lead: "nina",
    members: ["nina", "hana", "maya"],
    start: -84,
    target: 26,
    tasks: ["design", "test2", "safety"].map(id),
  });
  await makeModule(ctx, "npd", {
    name: "Production start",
    description: "Tools, line and the pilot series.",
    status: "in-progress",
    lead: "maya",
    members: ["maya", "tomas", "ines", "amara"],
    start: -20,
    target: 40,
    tasks: ["tool", "line", "pilot", "cost"].map(id),
  });
  await makeModule(ctx, "npd", {
    name: "Launch",
    description: "Manual, fair and first customers.",
    status: "planned",
    lead: "marcus",
    members: ["marcus", "sam"],
    start: 6,
    target: 55,
    tasks: ["manual", "fair", "release"].map(id),
  });
  await makeComments(ctx, "npd", [
    [
      id("test2"),
      "hana",
      "200 hours done. Seal stays at 61 °C, the limit is 80 °C.",
      { thumbs_up: ["maya", "nina", "elena"] },
    ],
    [
      id("test2"),
      "maya",
      "Very good. {hana} please keep the old seal for the report.",
    ],
    [
      id("tool"),
      "ines",
      "The foundry needs one more week. I asked for the first castings by hand, so the test can go on.",
    ],
    [id("tool"), "maya", "Thanks {ines}. That keeps the pilot date safe."],
    [
      id("cost"),
      "omar",
      "We are 4 % over the target. The motor is the biggest part.",
    ],
  ]);
  // Sign-offs: one waits, one went through, one was sent back.
  await ctx.scene("npd.approvals", async (s) => {
    await s.post("maya", `/task-approval/task/${id("cost")}`, {
      approverIds: ctx.uids("elena", "omar"),
      requiredCount: 2,
      reason: "Please agree to the cost of the first series.",
    });
    const freeze = await s.post("nina", `/task-approval/task/${id("design")}`, {
      approverIds: ctx.uids("maya"),
      reason: "The drawing set is complete.",
    });
    await s.post("maya", `/task-approval/task/${id("design")}/decision`, {
      requestId: freeze.current.id,
      decision: "approved",
      comment: "Good work. Go ahead.",
    });
    const manual = await s.post("nina", `/task-approval/task/${id("manual")}`, {
      approverIds: ctx.uids("marcus"),
      reason: "Is the outline right for customers?",
    });
    await s.post("marcus", `/task-approval/task/${id("manual")}/decision`, {
      requestId: manual.current.id,
      decision: "changes_requested",
      comment: "Please start with the quick start page.",
    });
  });
  await ctx.scene("npd.updates", async (s) => {
    const path = `/project-update/project/${ctx.need("project.npd").id}`;
    const first = await s.post("maya", path, {
      health: "on_track",
      summary: "Design is frozen and prototype 2 runs on the bench.",
      highlights: "Seal temperature is well under the limit.",
      nextSteps: "Finish the 500 hours and agree on the cost.",
    });
    await s.post("elena", `/project-update/${first.id}/comment`, {
      content: "Great news, thank you all.",
    });
    await s.put("elena", `/project-update/${first.id}/reaction/heart`);
    await s.post("maya", path, {
      health: "at_risk",
      summary: "The casting tool is late, the pilot date still holds.",
      highlights: "200 of 500 test hours are done.",
      blockers: "The foundry needs one more week for the tool.",
      nextSteps: "First castings by hand, decision on the line on Monday.",
    });
    await s.put("elena", `${path}/follow`, { following: true });
    await s.post(
      "nina",
      `/project-update/project/${ctx.need("project.web").id}`,
      {
        health: "on_track",
        summary:
          "Sprint 23 is half way. The pump finder can be tried on the test server.",
        nextSteps: "Compare page and the service area.",
      },
    );
  });
}

async function facilities(ctx) {
  await makeProject(ctx, "fac", {
    name: "Facilities requests",
    slug: "FAC",
    icon: "Building2",
    description: "Something broken in the building? Send it here.",
    lead: "daniel",
    template: { id: "facilities-service-desk", sampleData: false },
    features: { intakeEnabled: true, viewsEnabled: true },
  });
  await ctx.scene("fac.form", async (s) => {
    const { id, columns } = ctx.need("project.fac");
    const form = await s.put("daniel", `/intake-form/project/${id}`, {
      enabled: true,
      title: "Tell us what is broken",
      intro: "Two sentences are enough. A photo helps.",
      descriptionField: "optional",
      emailField: "optional",
      nameField: "required",
      confirmationMessage: "Thank you! We look at new requests every morning.",
    });
    const token = form.path.split("/").pop();
    const visitor = new Session(ctx.target, { name: "Visitor" });
    for (const [title, description, name] of [
      [
        "Light in the car park is out",
        "The second lamp from the gate.",
        "Jo from the front desk",
      ],
      [
        "Coffee machine leaks",
        "There is water under it every morning.",
        "Second floor",
      ],
      [
        "Door of hall 2 closes too fast",
        "It nearly hit a trolley today.",
        "Line 1",
      ],
    ]) {
      await s.write(visitor, "POST", `/public-form/${token}`, {
        title,
        description,
        name,
        elapsedMs: 42_000,
      });
    }
    for (const [who, title, description, priority] of [
      [
        "grace",
        "New shelf labels in the depot",
        "Aisle C, rows 1 to 8.",
        "medium",
      ],
      [
        "amara",
        "Heating in hall 1 is too weak",
        "12 degrees at the start of the shift.",
        "high",
      ],
      [
        "marcus",
        "Second screen for the meeting room",
        "For calls with customers.",
        "low",
      ],
      ["hana", "Coffee machine is leaking", "Again.", "low"],
    ]) {
      await s.post(who, `/intake/project/${id}`, {
        title,
        description,
        priority,
      });
    }
    const { items } = await s.get("daniel", `/intake/project/${id}`);
    const item = (text) =>
      items.find((row) => (row.title ?? row.task.title).startsWith(text));
    const open = Object.keys(columns)[0];
    const accepted = await s.try("accept a request", () =>
      s.post("daniel", `/intake/item/${item("Heating").id}/accept`, {
        status: open,
      }),
    );
    await s.try("accept a request", () =>
      s.post(
        "daniel",
        `/intake/item/${item("Coffee machine leaks").id}/accept`,
        { status: open },
      ),
    );
    await s.try("decline a request", () =>
      s.post("daniel", `/intake/item/${item("Second screen").id}/decline`, {
        note: "The room is rebuilt next month and gets a new screen then.",
      }),
    );
    await s.try("snooze a request", () =>
      s.post("daniel", `/intake/item/${item("New shelf").id}/snooze`, {
        until: at(workOffset(5), 8),
      }),
    );
    return { token, accepted: accepted?.id ?? null };
  });
  const first = Object.keys(ctx.find("project.fac")?.columns ?? {});
  await makeTasks(ctx, "fac", [
    [
      "filters",
      "Change the air filters in the office",
      first[0],
      "medium",
      ["viktor"],
      [],
      1,
      workOffset(3),
      {},
    ],
    [
      "gate",
      "Repair the delivery gate",
      first[1] ?? first[0],
      "high",
      ["viktor"],
      ["safety"],
      -3,
      workOffset(1),
      {},
    ],
    [
      "plants",
      "Water plan for the holidays",
      first[0],
      "low",
      ["nina"],
      [],
      null,
      workOffset(12),
      {},
    ],
  ]);
}

async function hiring(ctx) {
  await makeProject(ctx, "hr", {
    name: "Hiring",
    slug: "HIRE",
    icon: "Users",
    description:
      "Open jobs and candidates. Only the people who need it can see this project.",
    lead: "elena",
    visibility: "restricted",
    template: { id: "recruitment", sampleData: true },
  });
}

async function oldProjects(ctx) {
  await makeProject(ctx, "fair", {
    name: "Autumn trade fair",
    slug: "FAIR",
    icon: "CalendarDays",
    description: "Our stand at last autumn's fair.",
    lead: "marcus",
    features: { viewsEnabled: true, pagesEnabled: true },
  });
  await makeHistory(ctx, "fair", [
    ["Book the stand", "marcus", -160, -158, -150, "High", ""],
    ["Pump to show on the stand", "maya", -140, -130, -112, "High", ""],
    ["Flyers and price list", "sam", -130, -120, -108, "Medium", "Design"],
    [
      "Call the 34 contacts from the fair",
      "marcus",
      -100,
      -98,
      -84,
      "High",
      "Customer",
    ],
  ]);
  await ctx.scene("fair.archive", (s) =>
    s.put("daniel", `/project/${ctx.need("project.fair").id}/archive`),
  );
  await makeProject(ctx, "bin", {
    name: "Test project, please ignore",
    slug: "TEST",
    icon: "FlaskConical",
    description: "Made to try things out.",
    lead: "daniel",
  });
  await ctx.scene("bin.trash", (s) =>
    s.del("elena", `/project/${ctx.need("project.bin").id}`),
  );
}
