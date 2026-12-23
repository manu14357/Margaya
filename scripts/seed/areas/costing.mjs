// What an hour costs, what projects may spend, and what people spent.

import { day } from "../lib/dates.mjs";

export const title = "Costs and budgets";

export async function run(ctx) {
  const root = `/costing/workspace/${ctx.id}`;

  await ctx.scene("rates", async (s) => {
    const centers = ctx.need("workcenters");
    for (const [kind, subjectType, subjectId, rateMinor, note] of [
      ["labour", "default", null, 3200, "Average of the plant"],
      ["labour", "member", ctx.uid("viktor"), 3900, null],
      ["labour", "member", ctx.uid("nina"), 4100, null],
      ["labour", "member", ctx.uid("daniel"), 4600, null],
      ["labour", "member", ctx.uid("amara"), 3100, null],
      ["machine", "work_center", centers.mill1, 5400, null],
      ["machine", "work_center", centers.mill2, 4800, null],
      ["machine", "work_center", centers.lathe, 3600, null],
      ["machine", "work_center", centers.booth, 2900, null],
      ["overhead", "default", null, 1100, "Hall, power, cleaning"],
      ["bill", "default", null, 9500, "What customers pay"],
    ]) {
      await s.post("elena", `${root}/rates`, {
        kind,
        subjectType,
        subjectId,
        rateMinor,
        validFrom: day(-365),
        note,
      });
    }
  });

  await ctx.scene("budgets", async (s) => {
    for (const [project, budgets] of [
      [
        "web",
        [
          { kind: "total", amountMinor: 4_800_000, minutes: 60_000 },
          { kind: "labour", amountMinor: 3_600_000 },
          { kind: "expense", amountMinor: 900_000 },
        ],
      ],
      [
        "npd",
        [
          { kind: "total", amountMinor: 12_500_000 },
          { kind: "material", amountMinor: 5_000_000 },
          { kind: "expense", amountMinor: 2_500_000 },
        ],
      ],
      ["app", [{ kind: "total", amountMinor: 60_000 }]],
      ["mnt", [{ kind: "total", amountMinor: 1_800_000 }]],
    ]) {
      await s.put(
        "elena",
        `/costing/project/${ctx.need(`project.${project}`).id}/budget`,
        { budgets },
      );
    }
  });

  await ctx.scene("expenses", async (s) => {
    const add = async (
      who,
      project,
      kind,
      description,
      amountMinor,
      ago,
      extra = {},
    ) => {
      const row = await s.post(
        who,
        `/costing/project/${ctx.need(`project.${project}`).id}/expenses`,
        {
          kind,
          description,
          amountMinor,
          entryDate: day(-ago),
          ...extra,
        },
      );
      return row.id ?? row.expense?.id;
    };
    const decide = (id, action, note) =>
      s.post("omar", `/costing/expense/${id}/${action}`, note ? { note } : {});
    const taskId = ctx.find("task.web.stories")?.id;
    await decide(
      await add(
        "elena",
        "web",
        "expense",
        "Photographer, half a day",
        48_000,
        19,
      ),
      "approve",
    );
    await decide(
      await add(
        "daniel",
        "web",
        "expense",
        "Fonts for the website, one year",
        18_900,
        24,
      ),
      "approve",
    );
    await decide(
      await add(
        "elena",
        "web",
        "expense",
        "Train to the dairy",
        6_420,
        3,
        taskId ? { taskId } : {},
      ),
      "approve",
    );
    await decide(
      await add(
        "elena",
        "npd",
        "material",
        "Plastic model of the housing",
        31_500,
        40,
      ),
      "approve",
    );
    await decide(
      await add(
        "daniel",
        "npd",
        "expense",
        "Test laboratory, noise",
        128_000,
        12,
        { billable: false },
      ),
      "approve",
    );
    await decide(
      await add(
        "elena",
        "npd",
        "expense",
        "Dinner with the foundry",
        21_300,
        9,
      ),
      "reject",
      "Please send the receipt.",
    );
    await add(
      "elena",
      "npd",
      "material",
      "Second set of seals for the bench",
      9_800,
      1,
    );
    await add("daniel", "app", "expense", "Two test phones", 71_900, 2);
    const wrong = await add(
      "daniel",
      "web",
      "expense",
      "Booked twice",
      18_900,
      20,
    );
    await s.post("daniel", `/costing/expense/${wrong}/withdraw`);
  });
  // One project has spent more than it may.
  await ctx.scene("expenses.over", async (s) => {
    const row = await s.post(
      "daniel",
      `/costing/project/${ctx.need("project.app").id}/expenses`,
      {
        kind: "expense",
        description: "Test service for old phones, one year",
        amountMinor: 71_900,
        entryDate: day(-16),
      },
    );
    await s.post(
      "omar",
      `/costing/expense/${row.id ?? row.expense.id}/approve`,
      {},
    );
  });
  await ctx.scene("budgets.price", async (s) => {
    for (const project of ["web", "npd"]) {
      await s.post(
        "elena",
        `/costing/project/${ctx.need(`project.${project}`).id}/price-time`,
      );
    }
  });
}
