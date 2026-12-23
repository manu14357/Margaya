// The register of machines and gauges, repairs in every state, planned
// service, reasons for failures, tools that are lent out, machine signals.

import { at, day, pastAt, workOffset } from "../lib/dates.mjs";

export const title = "Maintenance and assets";

export async function run(ctx) {
  const root = `/maintenance/workspace/${ctx.id}`;

  await ctx.scene("register", async (s) => {
    const projects = [ctx.need("project.mnt").id];
    const made = {};
    const add = async (key, kind, code, name, parent, extra = {}) => {
      const row = await s.post("elena", "/asset-register", {
        workspaceId: ctx.id,
        kind,
        code,
        name,
        parentId: parent ? made[parent] : null,
        projectIds: projects,
        ...extra,
      });
      made[key] = row.id;
    };
    const facts = (...pairs) => ({
      properties: pairs.map(([key, value]) => ({ key, value })),
    });
    await add("mill", "location", "MR", "Mill Road Plant");
    await add("hall1", "location", "MR-H1", "Hall 1, machining", "mill");
    await add("hall2", "location", "MR-H2", "Hall 2, assembly", "mill");
    await add("lab", "location", "MR-QL", "Quality room", "mill");
    await add(
      "mill1",
      "asset",
      "M-101",
      "Milling centre 1",
      "hall1",
      facts(
        ["Built", "2019"],
        ["Spindle", "12,000 rpm"],
        ["Service contract", "Mill Care Partners"],
      ),
    );
    await add(
      "mill2",
      "asset",
      "M-102",
      "Milling centre 2",
      "hall1",
      facts(["Built", "2014"], ["Spindle", "10,000 rpm"]),
    );
    await add(
      "lathe",
      "asset",
      "M-110",
      "Lathe",
      "hall1",
      facts(["Built", "2017"], ["Bar size", "up to 65 mm"]),
    );
    await add(
      "booth",
      "asset",
      "M-201",
      "Coating booth",
      "hall2",
      facts(["Filter", "F7, change every 6 weeks"]),
    );
    await add(
      "bench",
      "asset",
      "M-210",
      "Leak test bench",
      "hall2",
      facts(["Range", "0 to 25 bar"]),
    );
    await add(
      "crane",
      "asset",
      "M-220",
      "Overhead crane, 1 t",
      "hall2",
      facts(["Next inspection", "see plan"]),
    );
    await add("compressor", "asset", "M-301", "Air compressor", "hall1", {
      ...facts(["Pressure", "7.5 bar"]),
      status: "out_of_service",
      notes: "Waits for a new valve.",
    });
    await add("press", "asset", "M-090", "Old hand press", "hall2", {
      status: "retired",
    });
    await add(
      "caliper1",
      "asset",
      "G-001",
      "Digital caliper 150 mm",
      "lab",
      facts(["Serial", "DC-88412"]),
    );
    await add(
      "caliper2",
      "asset",
      "G-002",
      "Digital caliper 150 mm, line",
      "hall2",
      facts(["Serial", "DC-88413"]),
    );
    await add(
      "micro",
      "asset",
      "G-010",
      "Micrometer 0 to 25 mm",
      "lab",
      facts(["Serial", "MM-2207"]),
    );
    await add(
      "gauge",
      "asset",
      "G-020",
      "Pressure gauge 25 bar",
      "hall2",
      facts(["Serial", "PG-5510"]),
    );
    await add(
      "torque",
      "asset",
      "G-030",
      "Torque wrench 10 to 50 Nm",
      "hall2",
      facts(["Serial", "TW-310"]),
    );
    await add(
      "block",
      "asset",
      "G-100",
      "Gauge blocks, set of 47",
      "lab",
      facts(["Class", "1"]),
    );
    return made;
  });
  await ctx.scene("register.centers", async (s) => {
    const centers = ctx.need("workcenters");
    const assets = ctx.need("register");
    for (const key of ["mill1", "mill2", "lathe", "booth", "bench"]) {
      await s.patch("elena", `/maintenance/work-centers/${centers[key]}`, {
        assetId: assets[key],
      });
    }
  });

  await ctx.scene("failures", async (s) => {
    const made = {};
    for (const [key, name, type] of [
      ["bearing", "Bearing worn", "maintenance"],
      ["leak", "Coolant leak", "maintenance"],
      ["sensor", "Sensor fault", "maintenance"],
      ["belt", "Belt loose or torn", "maintenance"],
      ["wrong", "Used wrongly", "operations"],
      ["offset", "Out of tolerance", "quality"],
    ]) {
      made[key] = (
        await s.post("elena", `${root}/failure-modes`, { name, type })
      ).id;
    }
    return made;
  });

  await ctx.scene("maintenance.checklist", async (s) => {
    const { id } = ctx.need("project.mnt");
    const list = await s.post(
      "daniel",
      `/inspection/project/${id}/checklists`,
      {
        name: "Milling centre, weekly",
        description: "Ten minutes with the machine off.",
        passScore: 80,
        followUpMode: "auto",
        followUpProjectId: id,
        followUpDueDays: 3,
        sections: [
          {
            id: "clean",
            title: "Clean and look",
            items: [
              {
                id: "chips",
                kind: "pass_fail",
                label: "Chip tray is empty",
                required: true,
              },
              {
                id: "door",
                kind: "pass_fail",
                label: "Door switch stops the spindle",
                required: true,
                critical: true,
              },
            ],
          },
          {
            id: "values",
            title: "Values",
            items: [
              {
                id: "level",
                kind: "number",
                label: "Coolant level",
                unit: "%",
                min: 60,
                max: 100,
                required: true,
              },
              {
                id: "conc",
                kind: "number",
                label: "Coolant strength",
                unit: "%",
                min: 6,
                max: 10,
              },
              { id: "note", kind: "text", label: "Anything unusual?" },
            ],
          },
        ],
      },
    );
    return { id: list.id };
  });

  const order = orderMaker(ctx);
  const finish =
    (from, to, failure) =>
    async (s, { id, taskId, failures }) => {
      await s.patch("elena", `/maintenance/orders/${id}`, {
        actualStart: from,
        actualEnd: to,
        actualFailureModeId: failure ? failures[failure] : null,
      });
      await s.put("elena", `/task/status/${taskId}`, { status: "done" });
    };

  // Months of repairs, so the scoreboard has times between failures.
  await order(
    "old1",
    {
      title: "Spindle of milling centre 2 is loud",
      center: "mill2",
      failure: "bearing",
      impact: "down",
      priority: "urgent",
      severity: "oem_required",
      takesOffline: true,
    },
    finish(pastAt(-74, 7), pastAt(-72, 15), "bearing"),
  );
  await order(
    "old2",
    {
      title: "Coolant pump of the lathe leaks",
      center: "lathe",
      failure: "leak",
      impact: "impact",
      priority: "high",
    },
    finish(pastAt(-52, 9), pastAt(-52, 13), "leak"),
  );
  await order(
    "old3",
    {
      title: "Door sensor of milling centre 1",
      center: "mill1",
      failure: "sensor",
      impact: "down",
      priority: "high",
      takesOffline: true,
    },
    finish(pastAt(-33, 10), pastAt(-33, 14, 30), "sensor"),
  );
  await order(
    "old4",
    {
      title: "Milling centre 2: belt slips",
      center: "mill2",
      failure: "belt",
      impact: "down",
      priority: "urgent",
      takesOffline: true,
    },
    finish(pastAt(-19, 6, 30), pastAt(-19, 11), "belt"),
  );
  await order(
    "old5",
    {
      title: "Test bench shows 0.3 bar too much",
      center: "bench",
      failure: "offset",
      impact: "impact",
      source: "quality",
    },
    finish(pastAt(-8, 13), pastAt(-8, 15), "offset"),
  );

  await order("filter", {
    title: "Change the filter of the coating booth",
    center: "booth",
    impact: "planned",
    source: "scheduled",
    severity: "preventive",
    dueDate: at(workOffset(2), 15),
    plannedStart: at(workOffset(2), 13),
    plannedEnd: at(workOffset(2), 15),
  });
  await order(
    "valve",
    {
      title: "New valve for the air compressor",
      asset: "compressor",
      impact: "impact",
      priority: "high",
      dueDate: at(workOffset(-4), 12),
    },
    async (s, { taskId }) => {
      await s.post("viktor", `/comment/${taskId}`, {
        content:
          "The valve is on its way since Monday. {ines} can you ask again?".replace(
            "{ines}",
            "Ines,",
          ),
      });
    },
  );
  await order("lamp", {
    title: "Lamp above the lathe",
    center: "lathe",
    impact: "none",
    priority: "low",
    severity: "operator_performed",
    who: ["amara"],
  });

  await ctx.scene("mo.requests", async (s) => {
    const centers = ctx.need("workcenters");
    for (const [who, body] of [
      [
        "amara",
        {
          title: "Milling centre 1 drips oil",
          description:
            "A small spot under the left side, new since this morning.",
          workCenterId: centers.mill1,
          impact: "impact",
        },
      ],
      ["viktor", { title: "Fork lift squeaks when it turns", impact: "none" }],
      [
        "amara",
        {
          title: "Test bench valve is hard to open",
          workCenterId: centers.bench,
          impact: "none",
        },
      ],
    ]) {
      await s.post(who, `${root}/requests`, body);
    }
  });

  await ctx.scene("plans", async (s) => {
    const centers = ctx.need("workcenters");
    const assets = ctx.need("register");
    const projectId = ctx.need("project.mnt").id;
    const checklistId = ctx.need("maintenance.checklist").id;
    const plan = async (body) =>
      (
        await s.post("elena", `${root}/plans`, {
          projectId,
          assigneeId: ctx.uid("viktor"),
          ...body,
        })
      ).id;
    const weekly = await plan({
      name: "Milling centre 1: weekly check",
      workCenterId: centers.mill1,
      checklistId,
      frequency: "weekly",
      interval: 1,
      weekdays: [1],
      estimatedMinutes: 20,
      startDate: day(0),
    });
    await plan({
      name: "Milling centre 2: weekly check",
      workCenterId: centers.mill2,
      checklistId,
      frequency: "weekly",
      interval: 1,
      weekdays: [2],
      estimatedMinutes: 20,
      startDate: day(1),
    });
    const oil = await plan({
      name: "Lathe: change the oil",
      workCenterId: centers.lathe,
      frequency: "quarterly",
      interval: 1,
      priority: "high",
      estimatedMinutes: 90,
      takesOffline: true,
      leadDays: 7,
      parts: "5 l cutting oil, filter 3 µm",
      startDate: day(0),
    });
    await s.post("elena", `/maintenance/plans/${oil}/parts`, {
      itemId: ctx.need("item.oil").id,
      quantity: "5",
      siteId: ctx.need("sites").plant,
      binId: ctx.need("bins").hazard,
    });
    await plan({
      name: "Overhead crane: yearly inspection",
      assetId: assets.crane,
      frequency: "yearly",
      interval: 1,
      priority: "urgent",
      leadDays: 30,
      startDate: day(26),
    });
    await plan({
      name: "Milling centre 1: spindle service",
      workCenterId: centers.mill1,
      frequency: "yearly",
      interval: 1,
      usage: { meter: "run_hours", every: 2000 },
      startDate: day(90),
    });
    const paused = await plan({
      name: "Old hand press: grease",
      assetId: assets.press,
      frequency: "monthly",
      interval: 1,
      startDate: day(10),
    });
    await s.patch("elena", `/maintenance/plans/${paused}`, { active: false });
    for (const id of [weekly, oil]) {
      await s.try("the first order of a plan", () =>
        s.post("elena", `/maintenance/plans/${id}/generate-now`),
      );
    }
    return { weekly, oil };
  });

  // Gauges: one far too late, one due soon, one that failed.
  await ctx.scene("gauges", async (s) => {
    const assets = ctx.need("register");
    const types = {};
    for (const [key, name] of [
      ["length", "Length"],
      ["pressure", "Pressure"],
      ["torque", "Torque"],
    ]) {
      types[key] = (
        await s.post("elena", `/quality/workspace/${ctx.id}/gauge-types`, {
          name,
        })
      ).id;
    }
    for (const [asset, gaugeRole, type, every, checks] of [
      ["block", "master", "length", 730, [[-300, "pass", 25, 25.0001]]],
      [
        "caliper1",
        "working",
        "length",
        365,
        [
          [-400, "pass", 25, 25.01],
          [-34, "pass", 25, 25.0],
        ],
      ],
      ["caliper2", "working", "length", 180, [[-196, "pass", 25, 25.01]]],
      ["micro", "working", "length", 365, [[-345, "pass", 10, 10.001]]],
      [
        "gauge",
        "working",
        "pressure",
        180,
        [
          [-200, "pass", 12, 12.05],
          [-8, "fail", 12, 12.31],
        ],
      ],
      ["torque", "working", "torque", 365, [[-120, "pass", 22, 22.2]]],
    ]) {
      const id = assets[asset];
      await s.put("elena", `/quality/gauge/${id}`, {
        gaugeRole,
        gaugeTypeId: types[type],
        calibrationIntervalDays: every,
        ownerId: ctx.uid("hana"),
      });
      const unit = { length: "mm", pressure: "bar", torque: "Nm" }[type];
      for (const [ago, result, nominal, reading] of checks) {
        await s.post("hana", `/quality/gauge/${id}/calibrations`, {
          calibratedAt: at(ago, 11),
          result,
          asFound: [{ label: "Check point 1", nominal, reading, unit }],
          standardUsed:
            asset === "block"
              ? "Outside laboratory"
              : "Gauge blocks, set of 47",
          temperature: 20.4,
          humidity: 44,
          performedBy: ctx.uid("hana"),
          note:
            result === "fail"
              ? "0.3 bar too much. Out of use until it is repaired."
              : null,
        });
      }
    }
    return types;
  });

  await ctx.scene("tools", async (s) => {
    const siteId = ctx.need("sites").plant;
    const gauges = ctx.need("register");
    const tool = async (body) =>
      (await s.post("elena", `${root}/tools`, { siteId, ...body })).id;
    const wrench = await tool({
      name: "Torque wrench 1",
      serialNumber: "TW-310",
      itemId: ctx.need("item.wrench").id,
      gaugeId: gauges.torque,
      location: "Tool board, assembly",
    });
    const cutter = await tool({
      name: "Milling cutter 10 mm, no. 7",
      serialNumber: "MC-07",
      itemId: ctx.need("item.cutter").id,
      location: "Hall 1, drawer 3",
      lifeLimit: 400,
    });
    const jig = await tool({
      name: "Coating frame for housings",
      location: "Coating booth",
      lifeLimit: 1000,
    });
    const drill = await tool({
      name: "Cordless drill",
      serialNumber: "CD-22",
      location: "Service van",
    });
    const lost = await tool({
      name: "Laser for shaft alignment",
      serialNumber: "LA-3",
      location: "Service van",
    });
    const uses = (id, quantity) =>
      s.post("elena", `/maintenance/tools/${id}/uses`, { quantity });
    await uses(cutter, 372);
    await uses(jig, 240);
    await s.post("elena", `/maintenance/tools/${wrench}/check-out`, {
      holderKind: "member",
      userId: ctx.uid("amara"),
      dueBackAt: at(1, 14),
    });
    await s.post("elena", `/maintenance/tools/${drill}/check-out`, {
      holderKind: "member",
      userId: ctx.uid("viktor"),
      dueBackAt: at(3, 16),
      note: "For the dairy",
    });
    await s.patch("elena", `/maintenance/tools/${lost}`, { status: "lost" });
    return { wrench, cutter, jig };
  });

  await ctx.scene("signals", async (s) => {
    const centers = ctx.need("workcenters");
    const made = {};
    for (const [key, name] of [
      ["mill1", "Milling centre 1 control"],
      ["lathe", "Lathe control"],
      ["booth", "Booth fan"],
    ]) {
      const source = await s.post(
        "elena",
        `/machine-signals/${ctx.id}/sources`,
        {
          workCenterId: centers[key],
          name,
          offlineAfterMinutes: 720,
          attributeTime: true,
          requestAfterMinutes: key === "lathe" ? 30 : null,
        },
      );
      made[key] = { id: source.id ?? source.source?.id };
      const secret = source.key ?? source.secret ?? source.token;
      if (secret && key !== "booth") await push(ctx, s, secret, key);
    }
    return made;
  });

  await ctx.scene("maintenance.inspections", async (s) => {
    const checklistId = ctx.need("maintenance.checklist").id;
    const assets = ctx.need("register");
    const { id: projectId } = ctx.need("project.mnt");
    for (const [who, name, asset, values] of [
      [
        "daniel",
        "Weekly check, milling centre 1",
        "mill1",
        ["pass", "pass", 82, 8, "All fine"],
      ],
      [
        "amara",
        "Weekly check, milling centre 2",
        "mill2",
        ["fail", "pass", 48, 5, "Tray was full, coolant low"],
      ],
    ]) {
      const task = await s.post("elena", `/task/${projectId}`, {
        title: name,
        description: "",
        priority: "medium",
        status: "in-review",
        assigneeIds: ctx.uids(who),
      });
      await s.put("elena", `/asset-register/task/${task.id}`, {
        assetIds: [assets[asset]],
      });
      await s.post(who, `/inspection/task/${task.id}/record`, {
        checklistId,
        // Naming the machine needs the right to change the register.
        ...(who === "daniel" ? { assetId: assets[asset] } : {}),
        location: "Hall 1",
        answers: [
          { itemId: "chips", result: values[0] },
          { itemId: "door", result: values[1] },
          { itemId: "level", numberValue: values[2] },
          { itemId: "conc", numberValue: values[3] },
          { itemId: "note", textValue: values[4] },
        ],
        statement: "Checked with the machine off.",
      });
    }
    const open = await s.post("elena", `/task/${projectId}`, {
      title: "Weekly check, lathe",
      description: "",
      priority: "medium",
      status: "to-do",
      assigneeIds: ctx.uids("viktor"),
      dueDate: at(workOffset(1), 14),
    });
    await s.post("elena", `/inspection/task/${open.id}`, {
      checklistId,
      start: false,
      assetId: assets.lathe,
    });
  });
}

/** What the machine's control would send: running, idle, parts. */
async function push(ctx, s, secret, key) {
  await s.try("signals of a machine", async () => {
    const events =
      key === "mill1"
        ? [
            ["running", -150],
            ["idle", -95],
            ["running", -80],
          ]
        : [
            ["running", -200],
            ["down", -45],
          ];
    await s.write(
      ctx.publicSession(),
      "POST",
      "/machine-push",
      {
        signals: events.map(([state, minutes], index) => ({
          id: `demo-${key}-${index}`,
          state,
          at: new Date(Date.now() + minutes * 60_000).toISOString(),
        })),
      },
      { headers: { Authorization: `Bearer ${secret}` } },
    );
  });
}

/** Makes repair orders: `story` says what happened to one. */
function orderMaker(ctx) {
  return (key, body, story) =>
    ctx.scene(`mo.${key}`, async (s) => {
      const centers = ctx.need("workcenters");
      const failures = ctx.need("failures");
      const { center, asset, failure, who = ["viktor"], ...rest } = body;
      const made = await s.post("elena", "/maintenance/orders", {
        projectId: ctx.need("project.mnt").id,
        assigneeIds: who.length ? ctx.uids(...who) : [],
        workCenterId: center ? centers[center] : null,
        assetId: asset ? ctx.need("register")[asset] : null,
        suspectedFailureModeId: failure ? failures[failure] : null,
        ...rest,
      });
      const id = made.id ?? made.order?.id;
      const taskId = made.taskId ?? made.task?.id ?? made.order?.taskId;
      await story?.(s, { id, taskId, failures });
      return { id, taskId };
    });
}

/** Milling centre 2 is down today; the shop floor area tells how it began. */
export async function breakdown(ctx) {
  const order = orderMaker(ctx);
  await order(
    "down",
    {
      title: "Milling centre 2 stops with error 417",
      description: "Stops after ten minutes, every time.",
      center: "mill2",
      failure: "sensor",
      impact: "down",
      priority: "urgent",
      severity: "support_required",
      takesOffline: true,
      dueDate: at(0, 18),
    },
    async (s, { id, taskId }) => {
      await s.patch("elena", `/maintenance/orders/${id}`, {
        actualStart: pastAt(0, 6, 40),
      });
      await s.put("elena", `/task/status/${taskId}`, { status: "in-progress" });
      await s.post("viktor", `/comment/${taskId}`, {
        content: "It is the temperature sensor. New one comes at 14:00.",
      });
      await s.try("a spare part on the order", () =>
        s.post("elena", `/maintenance/orders/${id}/parts`, {
          itemId: ctx.need("item.bearing").id,
          quantity: "2",
          siteId: ctx.need("sites").plant,
          binId: ctx.need("bins").a2,
        }),
      );
    },
  );
}
