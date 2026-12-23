// What the plant makes and buys: categories, items, how they are made
// (materials and steps), costs, and one change on its way.

import { day, workOffset } from "../lib/dates.mjs";

export const title = "Items and methods";

const CATEGORIES = {
  pumps: [
    "Pumps",
    { defaultKind: "part", defaultSupply: "make", defaultTracking: "serial" },
  ],
  made: [
    "Machined parts",
    { defaultKind: "part", defaultSupply: "make", defaultTracking: "batch" },
  ],
  bought: [
    "Bought parts",
    { defaultKind: "part", defaultSupply: "buy", defaultTracking: "quantity" },
  ],
  raw: [
    "Raw material",
    { defaultKind: "material", defaultSupply: "buy", defaultTracking: "batch" },
  ],
  aids: [
    "Consumables",
    {
      defaultKind: "consumable",
      defaultSupply: "buy",
      defaultTracking: "quantity",
    },
  ],
  tools: [
    "Tools",
    { defaultKind: "tool", defaultSupply: "buy", defaultTracking: "quantity" },
  ],
};

// key: [number, name, category, kind, supply, tracking, unit, cost, weight, properties]
export const ITEMS = {
  cp200: [
    "CP-200",
    "Coolant pump CP-200",
    "pumps",
    "part",
    "make",
    "serial",
    "EA",
    "318.00",
    14.2,
    { Flow: "200 l/min", Pressure: "8 bar" },
  ],
  cp300: [
    "CP-300",
    "Coolant pump CP-300",
    "pumps",
    "part",
    "make",
    "serial",
    "EA",
    null,
    17.8,
    { Flow: "300 l/min", Pressure: "12 bar" },
  ],
  bs400: [
    "BS-400",
    "Booster set BS-400, two pumps",
    "pumps",
    "part",
    "make",
    "serial",
    "EA",
    "980.00",
    62,
    { Flow: "400 l/min", Pressure: "8 bar" },
  ],
  filter: [
    "FH-10",
    "Filter housing FH-10",
    "made",
    "part",
    "make",
    "quantity",
    "EA",
    "29.50",
    2.1,
    {},
  ],
  impeller: [
    "IM-120",
    "Impeller 120 mm",
    "made",
    "part",
    "make",
    "batch",
    "EA",
    "24.80",
    0.6,
    { Diameter: "120 mm", Material: "Aluminium" },
  ],
  shaft: [
    "SH-25",
    "Pump shaft 25 mm",
    "made",
    "part",
    "make",
    "batch",
    "EA",
    "13.90",
    1.1,
    { Diameter: "25 mm", Material: "Stainless steel" },
  ],
  housing: [
    "HS-200",
    "Pump housing, machined and coated",
    "made",
    "part",
    "make",
    "batch",
    "EA",
    "71.50",
    5.4,
    { Colour: "Grey" },
  ],
  sealkit: [
    "SK-25",
    "Seal kit 25 mm",
    "made",
    "part",
    "make",
    "batch",
    "EA",
    "17.10",
    0.2,
    {},
  ],
  casting: [
    "RC-200",
    "Raw casting for the CP-200 housing",
    "bought",
    "part",
    "buy",
    "batch",
    "EA",
    "38.50",
    6,
    {},
  ],
  motor: [
    "MT-15",
    "Motor 1.5 kW, foot mounted",
    "bought",
    "part",
    "buy",
    "batch",
    "EA",
    "112.00",
    8,
    { Power: "1.5 kW", Voltage: "400 V" },
  ],
  seal: [
    "SE-25",
    "Mechanical seal 25 mm",
    "bought",
    "part",
    "buy",
    "batch",
    "EA",
    "14.20",
    0.08,
    {},
  ],
  bearing: [
    "BR-6205",
    "Ball bearing 25 x 52 x 15",
    "bought",
    "part",
    "buy",
    "quantity",
    "EA",
    "3.90",
    0.13,
    {},
  ],
  bolt: [
    "BO-M8",
    "Bolt M8 x 30, zinc plated",
    "bought",
    "part",
    "buy",
    "quantity",
    "EA",
    "0.11",
    0.02,
    {},
  ],
  oring: [
    "OR-60",
    "O-ring 60 x 3",
    "bought",
    "part",
    "buy",
    "batch",
    "EA",
    "0.42",
    0.01,
    {},
  ],
  control: [
    "CB-04",
    "Control box for booster sets",
    "bought",
    "part",
    "buy",
    "serial",
    "EA",
    "240.00",
    4,
    {},
  ],
  frame: [
    "FR-400",
    "Steel frame for two pumps",
    "bought",
    "part",
    "buy",
    "quantity",
    "EA",
    "96.00",
    24,
    {},
  ],
  steel: [
    "ST-30",
    "Stainless steel bar 30 mm",
    "raw",
    "material",
    "buy",
    "batch",
    "m",
    "9.80",
    5.6,
    {},
  ],
  alu: [
    "AL-125",
    "Aluminium bar 125 mm",
    "raw",
    "material",
    "buy",
    "batch",
    "kg",
    "6.40",
    1,
    {},
  ],
  paint: [
    "PT-GREY",
    "Two-part coating, grey",
    "raw",
    "material",
    "buy",
    "batch",
    "kg",
    "18.00",
    1,
    { "Keep at": "5 to 25 °C" },
  ],
  oil: [
    "CO-5",
    "Cutting oil",
    "aids",
    "consumable",
    "buy",
    "quantity",
    "L",
    "4.10",
    0.9,
    {},
  ],
  crate: [
    "PK-CR1",
    "Wooden crate for one pump",
    "aids",
    "consumable",
    "buy",
    "quantity",
    "EA",
    "11.50",
    3,
    {},
  ],
  label: [
    "PK-LB",
    "Name plate, blank",
    "aids",
    "consumable",
    "buy",
    "quantity",
    "EA",
    "0.35",
    0.01,
    {},
  ],
  grease: [
    "GR-1",
    "Bearing grease",
    "aids",
    "consumable",
    "buy",
    "quantity",
    "kg",
    "12.00",
    1,
    {},
  ],
  cutter: [
    "TL-M10",
    "Milling cutter 10 mm",
    "tools",
    "tool",
    "buy",
    "quantity",
    "EA",
    "28.00",
    0.1,
    {},
  ],
  wrench: [
    "TL-TW",
    "Torque wrench 10 to 50 Nm",
    "tools",
    "tool",
    "buy",
    "quantity",
    "EA",
    "145.00",
    1.2,
    {},
  ],
  overhaul: [
    "SV-OH",
    "Pump overhaul in our workshop",
    null,
    "service",
    "make",
    "none",
    "h",
    "52.00",
    null,
    {},
  ],
  oldpump: [
    "CP-150",
    "Coolant pump CP-150 (old model)",
    "pumps",
    "part",
    "make",
    "serial",
    "EA",
    "290.00",
    13,
    {},
  ],
};

const PROCESSES = {
  milling: ["Milling", "process"],
  turning: ["Turning", "process"],
  coating: ["Coating", "process"],
  assembly: ["Assembly", "assembly"],
  test: ["Leak test", "inspection"],
  packing: ["Packing", "process"],
  plating: ["Zinc plating", "outside"],
};

const WORK_CENTERS = {
  mill1: ["Milling centre 1", "Machining", ["milling"]],
  mill2: ["Milling centre 2", "Machining", ["milling"]],
  lathe: ["Lathe", "Machining", ["turning"]],
  booth: ["Coating booth", "Finishing", ["coating"]],
  line: ["Assembly line", "Assembly", ["assembly"]],
  bench: ["Leak test bench", "Quality", ["test"]],
  pack: ["Packing table", "Shipping", ["packing"]],
};

export async function run(ctx) {
  await ctx.scene("workcenters", async (s) => {
    const siteId = ctx.need("sites").plant;
    const made = {};
    for (const [key, [name, department]] of Object.entries(WORK_CENTERS)) {
      made[key] = (
        await s.post("maya", `/maintenance/workspace/${ctx.id}/work-centers`, {
          name,
          department,
          siteId,
        })
      ).id;
    }
    return made;
  });
  await ctx.scene("processes", async (s) => {
    const centers = ctx.need("workcenters");
    const made = {};
    for (const [key, [name, type]] of Object.entries(PROCESSES)) {
      const runsIt = Object.entries(WORK_CENTERS)
        .filter(([, [, , processes]]) => processes.includes(key))
        .map(([center]) => centers[center]);
      made[key] = (
        await s.post("maya", `/maintenance/workspace/${ctx.id}/processes`, {
          name,
          type,
          ...(runsIt.length ? { workCenterIds: runsIt } : {}),
        })
      ).id;
    }
    return made;
  });

  await ctx.scene("categories", async (s) => {
    const units = ctx.need("units");
    const made = {};
    for (const [key, [name, defaults]] of Object.entries(CATEGORIES)) {
      made[key] = (
        await s.post("elena", `/items/workspace/${ctx.id}/categories`, {
          name,
          ...defaults,
          defaultUnitId: units.EA,
        })
      ).id;
    }
    return made;
  });

  // The company's own numbers while the list is made; new items get the
  // next free number afterwards.
  await ctx.scene("items.numbers", (s) =>
    s.patch("elena", `/items/workspace/${ctx.id}/settings`, {
      numberMode: "manual",
    }),
  );
  await ctx.all(
    Object.entries(ITEMS).map(
      ([key, row]) =>
        () =>
          ctx.scene(`item.${key}`, async (s) => {
            const [
              number,
              name,
              category,
              kind,
              supply,
              tracking,
              unit,
              cost,
              weightKg,
              properties,
            ] = row;
            const units = ctx.need("units");
            const item = await s.post("maya", `/items/workspace/${ctx.id}`, {
              number,
              name,
              kind,
              supply,
              tracking,
              unitId: units[unit],
              categoryId: category ? ctx.need("categories")[category] : null,
              weightKg,
              properties,
            });
            if (cost) {
              await s.put("elena", `/items/item/${item.id}/cost`, {
                unitCost: cost,
              });
            }
            return { id: item.id };
          }),
    ),
  );
  await ctx.scene("items.auto", (s) =>
    s.patch("elena", `/items/workspace/${ctx.id}/settings`, {
      numberMode: "auto",
    }),
  );

  const method = (key, note, operations, lines) =>
    ctx.scene(`method.${key}`, async (s) => {
      const item = ctx.need(`item.${key}`);
      const processes = ctx.need("processes");
      const centers = ctx.need("workcenters");
      const made = await s.post("maya", `/items/item/${item.id}/methods`, {
        note,
      });
      const methodId = (made.method ?? made).id;
      const operationIds = {};
      for (const [
        opKey,
        name,
        type,
        process,
        center,
        setup,
        run,
        instruction,
        extra = {},
      ] of operations) {
        const operation = await s.post(
          "maya",
          `/items/method/${methodId}/operations`,
          {
            name,
            type,
            processId: processes[process],
            workCenterId: center ? centers[center] : null,
            setupMinutes: String(setup),
            runMinutes: String(run),
            instruction,
            parallel: false,
          },
        );
        const operationId = operation.operations.at(-1).id;
        operationIds[opKey] = operationId;
        for (const step of extra.steps ?? []) {
          await s.post(
            "maya",
            `/items/method-operation/${operationId}/steps`,
            step,
          );
        }
        for (const [tool, quantity] of extra.tools ?? []) {
          await s.post("maya", `/items/method-operation/${operationId}/tools`, {
            toolItemId: ctx.need(`item.${tool}`).id,
            quantity: String(quantity),
          });
        }
        for (const [name, value, unit] of extra.parameters ?? []) {
          await s.post(
            "maya",
            `/items/method-operation/${operationId}/parameters`,
            { key: name, value, unit },
          );
        }
      }
      for (const [component, quantity, operation, extra = {}] of lines) {
        await s.post("maya", `/items/method/${methodId}/lines`, {
          componentItemId: ctx.need(`item.${component}`).id,
          quantity: String(quantity),
          operationId: operationIds[operation] ?? null,
          ...extra,
        });
      }
      return { id: methodId, operations: operationIds };
    });
  const activate = (key) =>
    ctx.scene(`method.${key}.active`, (s) =>
      s.post("maya", `/items/method/${ctx.need(`method.${key}`).id}/activate`),
    );

  await method(
    "impeller",
    "Standard since the first pump",
    [
      [
        "turn",
        "Turn the blank",
        "process",
        "turning",
        "lathe",
        20,
        6,
        "Clamp at 40 Nm. Leave 0.5 mm for milling.",
        { parameters: [["Speed", "1200", "rpm"]] },
      ],
      [
        "mill",
        "Mill the blades",
        "process",
        "milling",
        "mill1",
        30,
        14,
        "Use the soft jaws. Check blade 1 first.",
        {
          tools: [["cutter", 2]],
          steps: [
            {
              kind: "number",
              label: "Blade height",
              unit: "mm",
              min: "17.9",
              max: "18.1",
              required: true,
            },
          ],
        },
      ],
    ],
    [["alu", 1.4, "turn", { scrapPercent: "3" }]],
  );
  await method(
    "shaft",
    "Stainless, ground seat for the seal",
    [
      [
        "turn",
        "Turn and thread the shaft",
        "process",
        "turning",
        "lathe",
        25,
        9,
        "Seat for the seal: 25 h6.",
        {
          steps: [
            {
              kind: "number",
              label: "Seat diameter",
              unit: "mm",
              min: "24.987",
              max: "25.000",
              required: true,
            },
          ],
        },
      ],
    ],
    [["steel", 0.42, "turn", { scrapPercent: "4" }]],
  );
  await method(
    "housing",
    "Cast, milled and coated grey",
    [
      [
        "mill",
        "Mill the flange and the seat",
        "process",
        "milling",
        "mill2",
        40,
        18,
        "Zero on the cast mark.",
        { tools: [["cutter", 1]] },
      ],
      [
        "coat",
        "Coat grey",
        "process",
        "coating",
        "booth",
        15,
        8,
        "Two coats, 20 minutes apart. Wear a mask.",
        {
          parameters: [["Oven", "80", "°C"]],
          steps: [
            {
              kind: "pass_fail",
              label: "No runs, no bare spots",
              required: true,
            },
          ],
        },
      ],
    ],
    [
      ["casting", 1, "mill"],
      ["paint", 0.15, "coat", { consume: "backflush" }],
    ],
  );
  await method(
    "sealkit",
    "Packed as a kit for service too",
    [
      [
        "kit",
        "Put the kit together",
        "assembly",
        "assembly",
        "line",
        5,
        2,
        "One seal, two O-rings, in a clean bag.",
      ],
    ],
    [
      ["seal", 1, "kit"],
      ["oring", 2, "kit"],
    ],
  );
  for (const key of ["impeller", "shaft", "housing", "sealkit"])
    await activate(key);
  await method(
    "cp200",
    "Current build",
    [
      [
        "build",
        "Assemble the pump",
        "assembly",
        "assembly",
        "line",
        10,
        26,
        "Grease the bearings. Bolts crosswise, 22 Nm.",
        {
          tools: [["wrench", 1]],
          steps: [
            {
              kind: "number",
              label: "Torque of the last bolt",
              unit: "Nm",
              min: "21",
              max: "23",
              required: true,
            },
            { kind: "pass_fail", label: "Shaft turns freely", required: true },
          ],
        },
      ],
      [
        "test",
        "Leak test",
        "inspection",
        "test",
        "bench",
        5,
        8,
        "12 bar for five minutes. No drop.",
        {
          steps: [
            {
              kind: "number",
              label: "Pressure after five minutes",
              unit: "bar",
              min: "11.8",
              max: "12.5",
              required: true,
            },
          ],
        },
      ],
      [
        "pack",
        "Pack for shipping",
        "process",
        "packing",
        "pack",
        0,
        6,
        "Name plate, data sheet, crate.",
      ],
    ],
    [
      ["housing", 1, "build"],
      ["impeller", 1, "build"],
      ["shaft", 1, "build"],
      ["sealkit", 1, "build"],
      ["motor", 1, "build"],
      ["bearing", 2, "build", { consume: "backflush" }],
      ["bolt", 8, "build", { consume: "backflush" }],
      ["label", 1, "pack", { consume: "backflush" }],
      ["crate", 1, "pack", { consume: "backflush" }],
    ],
  );
  await activate("cp200");
  await method(
    "filter",
    "Same casting as before, milled only",
    [
      [
        "mill",
        "Mill both ends",
        "process",
        "milling",
        "mill1",
        20,
        10,
        "Deburr by hand.",
      ],
      ["pack", "Pack ten in a box", "process", "packing", "pack", 0, 1, null],
    ],
    [
      ["alu", 2.6, "mill"],
      ["oring", 1, "pack"],
    ],
  );
  await activate("filter");
  await method(
    "bs400",
    "Two CP-200 on one frame",
    [
      [
        "mount",
        "Mount both pumps on the frame",
        "assembly",
        "assembly",
        "line",
        20,
        55,
        "Lift with the crane. Align with the laser.",
      ],
      [
        "wire",
        "Wire the control box",
        "assembly",
        "assembly",
        "line",
        10,
        40,
        "Only people with the electrical skill.",
      ],
      [
        "test",
        "Run together for ten minutes",
        "inspection",
        "test",
        "bench",
        10,
        20,
        "Both pumps, change over twice.",
      ],
    ],
    [
      ["cp200", 2, "mount"],
      ["frame", 1, "mount"],
      ["bolt", 16, "mount", { consume: "backflush" }],
      ["control", 1, "wire"],
    ],
  );
  await activate("bs400");
  // The new pump is still being planned: its method stays a draft.
  await method(
    "cp300",
    "Draft for the pilot series",
    [
      [
        "build",
        "Assemble the pump",
        "assembly",
        "assembly",
        "line",
        15,
        32,
        "Like the CP-200, bolts at 28 Nm.",
      ],
      [
        "test",
        "Leak test",
        "inspection",
        "test",
        "bench",
        5,
        10,
        "16 bar for five minutes.",
      ],
    ],
    [
      ["shaft", 1, "build"],
      ["sealkit", 1, "build"],
      ["motor", 1, "build"],
      ["bolt", 10, "build"],
    ],
  );

  await ctx.scene("items.states", async (s) => {
    for (const key of [
      "cp200",
      "bs400",
      "filter",
      "impeller",
      "shaft",
      "housing",
      "sealkit",
      "motor",
      "seal",
      "casting",
    ]) {
      await s.post(
        "maya",
        `/items/item/${ctx.need(`item.${key}`).id}/release`,
        { useInBoms: true },
      );
    }
    await s.put(
      "maya",
      `/items/item/${ctx.need("item.oldpump").id}/supersession`,
      {
        mode: "consume_first",
        successorItemId: ctx.need("item.cp200").id,
        discontinuedOn: day(-120),
        note: "Spare parts stay available for eight years.",
      },
    );
    await s.post("maya", `/items/item/${ctx.need("item.oldpump").id}/release`);
    await s.post("maya", `/items/item/${ctx.need("item.oldpump").id}/obsolete`);
  });
  await ctx.scene("items.cost", async (s) => {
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
  await ctx.scene("items.record", async (s) => {
    const { id } = ctx.need("item.cp200");
    const record = `/workspace/${ctx.id}/records/item/${id}`;
    await s.put("maya", `${record}/tags`, { tags: ["Best seller", "Coolant"] });
    await s.post("nina", `${record}/comments`, {
      content: "New photo for the website is in the files soon.",
    });
    const { id: fieldId } = await s.post(
      "elena",
      `/workspace/${ctx.id}/record-fields/item`,
      {
        name: "Noise at full speed",
        type: "text",
      },
    );
    await s.put("maya", `${record}/fields`, { values: { [fieldId]: "68 dB" } });
  });

  await ctx.scene("changes", async (s) => {
    const base = `/change-request/workspace/${ctx.id}`;
    const categories = {};
    for (const [key, name] of [
      ["quality", "Quality"],
      ["cost", "Cost"],
      ["customer", "Customer wish"],
    ]) {
      categories[key] = (
        await s.post("elena", `${base}/categories`, { name })
      ).id;
    }
    const make = (title, reason, category, item, changeType, due, who) =>
      s.post("maya", base, {
        title,
        reason,
        categoryId: categories[category],
        dueDate: day(workOffset(due)),
        assigneeIds: ctx.uids(who),
        items: [{ itemId: ctx.need(`item.${item}`).id, changeType }],
      });
    const seal = await make(
      "Seal seat 0.2 mm deeper",
      "Two pumps leaked after 900 hours.",
      "quality",
      "shaft",
      "revision",
      10,
      "nina",
    );
    await s.try("send a change to review", () =>
      s.post("maya", `/change-request/${seal.id}/stage`, {
        action: "submit",
        expectedStage: "draft",
        approval: {
          approverIds: ctx.uids("elena", "daniel"),
          requiredCount: 1,
          reason: "Please look at the new seat.",
        },
      }),
    );
    await make(
      "Cheaper crate for one pump",
      "Saves 3 euros for every pump.",
      "cost",
      "cp200",
      "version",
      25,
      "ines",
    );
    const paint = await make(
      "Blue coating for the dairy",
      "Customer asked for food safe blue.",
      "customer",
      "housing",
      "version",
      5,
      "nina",
    );
    await s.try("cancel a change", () =>
      s.post("maya", `/change-request/${paint.id}/stage`, {
        action: "cancel",
        expectedStage: "draft",
      }),
    );
    return { seal: seal.id };
  });
}
