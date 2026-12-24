// The last touches: wall screens, rules of the workspace, picking, saved
// lists, the go-live plan, signatures, and a few things still unread.

import { at, day, workOffset } from "../lib/dates.mjs";
import { makeTasks } from "../lib/work.mjs";
import { sendSignal } from "./maintenance.mjs";

export const title = "Wallboards and last touches";

export async function run(ctx) {
  const ws = `/workspace/${ctx.id}`;

  await ctx.scene("wallboards", async (s) => {
    const { id, columns } = ctx.need("project.plant");
    const centers = ctx.need("workcenters");
    const floor = await s.post("elena", `/wallboard/project/${id}`, {
      name: "Hall 1 screen",
      theme: "dark",
      showClock: true,
      slides: [
        { source: "board", dwellSeconds: 30 },
        {
          source: "work_center",
          workCenterId: centers.mill1,
          dwellSeconds: 30,
        },
        { source: "schedule", dwellSeconds: 45 },
        { source: "maintenance", dwellSeconds: 30 },
      ],
      tiles: [
        {
          label: "Pumps this week",
          kind: "manual",
          value: 9,
          unit: "pcs",
          target: 12,
          goodWhen: "above",
          warnAt: 8,
          alertAt: 5,
        },
        {
          label: "Scrap today",
          kind: "manual",
          value: 3,
          unit: "pcs",
          goodWhen: "below",
          warnAt: 4,
          alertAt: 8,
        },
        {
          label: "Late tasks",
          kind: "overdue",
          goodWhen: "below",
          warnAt: 1,
          alertAt: 4,
        },
        { label: "In work", kind: "column", columnId: columns["in-progress"] },
        {
          label: "Days without an accident",
          kind: "manual",
          value: 212,
          unit: "days",
        },
      ],
    });
    const web = await s.post(
      "elena",
      `/wallboard/project/${ctx.need("project.web").id}`,
      {
        name: "Office screen",
        theme: "light",
        slides: [
          { source: "board", dwellSeconds: 60 },
          {
            source: "view",
            viewId: ctx.find("views")?.plan ?? null,
            dwellSeconds: 60,
          },
        ].filter((slide) => slide.source !== "view" || slide.viewId),
        tiles: [
          {
            label: "Days until we go live",
            kind: "manual",
            value: 21,
            unit: "days",
          },
        ],
      },
    );
    return { floor: floor.path ?? null, web: web.path ?? null };
  });

  // The owner's own day: Home and Your work should not be empty for her.
  await makeTasks(ctx, "npd", [
    [
      "board",
      "Slides for the board: where the CP-300 stands",
      "in-progress",
      "high",
      ["elena"],
      ["research"],
      -1,
      0,
    ],
    [
      "price",
      "Decide the price of the CP-300",
      "to-do",
      "high",
      ["elena", "marcus"],
      ["customer"],
      workOffset(1),
      workOffset(3),
    ],
    [
      "foundry",
      "Call the foundry about the late tool",
      "to-do",
      "urgent",
      ["elena"],
      ["tooling"],
      -2,
      -1,
    ],
  ]);
  await makeTasks(ctx, "web", [
    [
      "texts",
      "Read the texts of the front page",
      "to-do",
      "medium",
      ["elena"],
      ["docs"],
      0,
      0,
    ],
  ]);

  // What the parts cost to make, now that rates and bought costs are known.
  await ctx.scene("costs.rollups", async (s) => {
    for (const key of [
      "impeller",
      "shaft",
      "housing",
      "sealkit",
      "cp200",
      "filter",
      "bs400",
    ]) {
      const { id } = ctx.need(`item.${key}`);
      await s.post("elena", `/items/item/${id}/cost-rollups`, { lotSize: 10 });
    }
  });

  // By now one machine runs, one waits and one is down.
  await ctx.scene("signals.now", async (s) => {
    const { lathe, booth } = ctx.need("signals");
    await sendSignal(ctx, s, lathe.key, "idle", "Waiting for a bar");
    await sendSignal(ctx, s, booth.key, "down", "Fan does not start");
  });

  await ctx.scene("automations", async (s) => {
    const root = `/workspace-automation/${ctx.id}`;
    const people = ctx.uids("maya", "tomas");
    for (const [name, trigger, actions] of [
      [
        "Tell planning when stock is low",
        { type: "stock_below_minimum" },
        [
          {
            type: "notify",
            userIds: ctx.uids("ines"),
            message: "Please look at the reorder list.",
          },
        ],
      ],
      [
        "Late work order: tell the plant",
        { type: "work_order_late" },
        [{ type: "notify", userIds: people, message: "This order is late." }],
      ],
      [
        "Machine down: tell everybody who needs it",
        { type: "maintenance_order_down" },
        [{ type: "notify", userIds: people, message: "A machine is down." }],
      ],
      [
        "Quote accepted: say thank you",
        { type: "sales_quote_accepted" },
        [
          {
            type: "notify",
            userIds: ctx.uids("marcus", "elena"),
            message: "A customer said yes.",
          },
        ],
      ],
    ]) {
      await s.try(`the rule ${name}`, () =>
        s.post("elena", root, { name, trigger, actions }),
      );
    }
  });
  // One event for each rule, so their history is not empty.
  await ctx.scene("automations.try", async (s) => {
    const order = await s.post("elena", "/maintenance/orders", {
      projectId: ctx.need("project.mnt").id,
      title: "Coating booth: fan does not start",
      workCenterId: ctx.need("workcenters").booth,
      impact: "down",
      priority: "urgent",
      takesOffline: true,
      assigneeIds: ctx.uids("viktor"),
      dueDate: at(0, 17),
    });
    return { id: order.id };
  });

  await ctx.scene("notify", async (s) => {
    const groups = ctx.need("groups");
    for (const [topic, key] of [
      ["calibration_due", "quality"],
      ["maintenance_order", "maintenance"],
      ["work_order_completed", "leads"],
    ]) {
      await s.put("elena", `${ws}/notify-groups/${topic}`, {
        groupIds: [groups[key]],
      });
    }
  });

  await ctx.scene("picking", async (s) => {
    const task = await s.post(
      "elena",
      `/task/${ctx.need("project.plant").id}`,
      {
        title: "Bring the parts for the spring pumps to the line",
        description: "",
        priority: "medium",
        status: "to-do",
        assigneeIds: ctx.uids("grace"),
        dueDate: at(workOffset(1), 12),
      },
    );
    await s.put("elena", `/items/task/${task.id}`, {
      items: [
        ["bearing", 20],
        ["bolt", 80],
        ["label", 10],
      ].map(([key, quantity]) => ({
        itemId: ctx.need(`item.${key}`).id,
        quantity: String(quantity),
        role: "material",
      })),
    });
    await s.post("elena", `/inventory/${ctx.id}/picking-lists`, {
      taskId: task.id,
      toBinId: ctx.need("bins").lineSide,
      assigneeId: ctx.uid("grace"),
    });
  });

  await ctx.scene("lists", async (s) => {
    for (const [list, name, filters] of [
      [
        "sales-orders",
        "To ship, soonest first",
        { status: "to_ship", sort: "due" },
      ],
      ["work-orders", "Late orders", { late: "true" }],
      ["purchase-orders", "Waiting for goods", { status: "released" }],
    ]) {
      await s.try(`the saved list ${name}`, () =>
        s.post("elena", `/list-view/${ctx.id}`, {
          list,
          name,
          filters,
          shared: true,
        }),
      );
    }
  });

  await ctx.scene("golive", async (s) => {
    const { sections = [] } = await s.get("elena", `${ws}/implementation`);
    let index = 0;
    for (const section of sections.slice(0, 5)) {
      for (const step of (section.steps ?? []).slice(0, 2)) {
        index += 1;
        await s.try("the go-live plan", () =>
          s.put("elena", `${ws}/implementation/plan`, {
            sectionKey: section.key,
            stepKey: step.key,
            ownerId: ctx.uid(["daniel", "maya", "ines", "marcus"][index % 4]),
            dueOn: day(workOffset(index * 4 - 6)),
          }),
        );
        if (index <= 3 && !step.done) {
          await s.try("a finished step", () =>
            s.put("elena", `${ws}/implementation/steps/${step.key}`, {
              done: true,
            }),
          );
        }
      }
    }
  });

  // Recalls need the finished pumps, so they come last.
  // It holds the pumps with these seals, so they have to be shipped first.
  await ctx.scene("recall", async (s) => {
    ctx.need("ship.done.HF-55018");
    const { lots } = await s.get("elena", `/lots/${ctx.id}/lots`, {
      q: "SW-0918",
    });
    if (!lots[0]) throw new Error("the batch SW-0918 was not made");
    const recall = await s.post("elena", `/lots/${ctx.id}/recalls`, {
      lotIds: [lots[0].id],
      title: "Seals SW-0918: soft edge",
      reason:
        "Sealwright tells us that some seals of this batch are too soft. We look at every pump they went into.",
      hold: true,
      projectId: ctx.need("project.qms").id,
    });
    return { id: recall.id ?? recall.recall?.id };
  });

  await ctx.scene("security", async (s) => {
    await s.put("elena", `/signatures/workspace/${ctx.id}/settings`, {
      kinds: ["controlled_document", "calibration_record"],
    });
    // A made-up address: only a server that allows private destinations takes
    // it. Any other rightly refuses, and the demo goes without a webhook.
    await s
      .post("elena", "/webhook", {
        workspaceId: ctx.id,
        name: "Our own script (switched off)",
        url: "https://hooks.fernhollow.example/margaya",
        events: ["task.*"],
        isActive: false,
      })
      .catch((error) => {
        if (error.status !== 400) throw error;
      });
  });

  // Elena reads some of her messages and leaves the others.
  await ctx.scene("inbox", async (s) => {
    for (const who of ["elena", "maya", "daniel"]) {
      const answer = await s.get(who, "/notification/inbox", {
        workspaceId: ctx.id,
      });
      const rows = Object.values(answer).find(Array.isArray) ?? [];
      const ids = rows
        .map((row) => row.id ?? row.notificationId ?? row.latest?.id)
        .filter(Boolean);
      for (const id of ids.slice(-4))
        await s.try("read a message", () =>
          s.patch(who, `/notification/${id}/read`),
        );
      if (ids[1])
        await s.try("snooze a message", () =>
          s.patch(who, `/notification/${ids[1]}/snooze`, { until: at(1, 8) }),
        );
      if (ids[2])
        await s.try("archive a message", () =>
          s.patch(who, `/notification/${ids[2]}/archive`),
        );
    }
  });
}
