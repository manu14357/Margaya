// Quality: inspection plans and lots, problems from the first look to the
// closed case, answers of a supplier, controlled documents, risks and FMEA.

import { at, day, workOffset } from "../lib/dates.mjs";

export const title = "Quality";

export async function run(ctx) {
  const root = `/quality/workspace/${ctx.id}`;
  const item = (key) => ctx.need(`item.${key}`).id;
  const projectId = () => ctx.need("project.qms").id;

  const plan = (key, body, publish = true) =>
    ctx.scene(`plan.${key}`, async (s) => {
      const made = await s.post("hana", `${root}/inspection-plans`, body);
      const id = made.id ?? made.plan?.id;
      if (publish)
        await s.post("hana", `/quality/inspection-plan/${id}/activate`);
      const full = await s.get("hana", `/quality/inspection-plan/${id}`);
      return {
        id,
        characteristics: (
          full.characteristics ?? full.plan.characteristics
        ).map((c) => ({ id: c.id, kind: c.kind })),
      };
    });
  await plan("casting", {
    name: "Castings from Ironvale",
    description: "Before they go to the milling centre.",
    usage: "receipt",
    itemId: item("casting"),
    supplierId: ctx.need("supplier.foundry").id,
    samplingRule: "first_n",
    sampleCount: 5,
    characteristics: [
      {
        name: "Wall thickness",
        kind: "number",
        nominal: 8,
        lowerLimit: 7.7,
        upperLimit: 8.4,
        unit: "mm",
        method: "Caliper",
        critical: true,
        reactionPlan: "Block the batch and call the foundry.",
      },
      {
        name: "Surface",
        kind: "choice",
        choices: ["Smooth", "Small holes", "Large holes"],
        acceptedChoices: ["Smooth", "Small holes"],
      },
      { name: "Certificate is there", kind: "pass_fail" },
    ],
  });
  await plan("seal", {
    name: "Mechanical seals",
    usage: "receipt",
    itemId: item("seal"),
    samplingRule: "aql",
    aqlLevel: "II",
    aqlValue: 1,
    characteristics: [
      {
        name: "Inner diameter",
        kind: "number",
        nominal: 25,
        lowerLimit: 24.98,
        upperLimit: 25.02,
        unit: "mm",
        critical: true,
      },
      { name: "Shiny side has no scratch", kind: "pass_fail", critical: true },
    ],
  });
  await plan("pump", {
    name: "Finished CP-200",
    usage: "final",
    itemId: item("cp200"),
    samplingRule: "all",
    reviewRequired: true,
    characteristics: [
      {
        name: "Flow",
        kind: "number",
        nominal: 200,
        lowerLimit: 192,
        upperLimit: 215,
        unit: "l/min",
        critical: true,
      },
      {
        name: "Noise",
        kind: "number",
        nominal: 68,
        upperLimit: 72,
        unit: "dB",
      },
      { name: "Name plate is right", kind: "pass_fail" },
    ],
  });
  await plan("impeller", {
    name: "Impeller, first piece",
    usage: "operation",
    itemId: item("impeller"),
    operationId: ctx.find("method.impeller")?.operations.mill,
    samplingRule: "first_n",
    sampleCount: 1,
    characteristics: [
      {
        name: "Blade height",
        kind: "number",
        nominal: 18,
        lowerLimit: 17.9,
        upperLimit: 18.1,
        unit: "mm",
        frequency: "first_piece",
      },
    ],
  });
  await plan(
    "motor",
    {
      name: "Motors, draft",
      usage: "receipt",
      itemId: item("motor"),
      samplingRule: "percent",
      samplePercent: 10,
      characteristics: [{ name: "Name plate", kind: "pass_fail" }],
    },
    false,
  );

  /** readings: one row of values per sample, in the order of the plan. */
  const lot = (key, planKey, lotSize, reference, readings, decision) =>
    ctx.scene(`inspection.${key}`, async (s) => {
      const { id: planId, characteristics } = ctx.need(`plan.${planKey}`);
      const made = await s.post("hana", `${root}/inspection-lots`, {
        planId,
        lotSize: String(lotSize),
        reference,
      });
      const id = made.id ?? made.lot?.id;
      if (readings.length) {
        await s.put("hana", `/quality/inspection-lot/${id}/readings`, {
          readings: readings.flatMap((row, sample) =>
            row.map((value, index) => {
              const { id: characteristicId, kind } = characteristics[index];
              return {
                characteristicId,
                sampleIndex: sample + 1,
                ...(kind === "number"
                  ? { numberValue: value }
                  : kind === "choice"
                    ? { choiceValue: value }
                    : { result: value }),
              };
            }),
          ),
        });
      }
      if (decision) {
        await s.post("hana", `/quality/inspection-lot/${id}/decide`, {
          result: decision[0],
          note: decision[1],
        });
        if (decision[2])
          await s.post("maya", `/quality/inspection-lot/${id}/review`, {
            approve: true,
            note: "Seen.",
          });
      }
      return { id };
    });
  await lot(
    "cast1",
    "casting",
    50,
    "IV-3388",
    [
      [8.1, "Smooth", "pass"],
      [8.0, "Smooth", "pass"],
      [7.9, "Small holes", "pass"],
      [8.2, "Smooth", "pass"],
      [8.1, "Smooth", "pass"],
    ],
    ["accepted", "Good batch"],
  );
  await lot(
    "cast2",
    "casting",
    24,
    "IV-3340",
    [
      [7.6, "Small holes", "pass"],
      [7.8, "Large holes", "pass"],
      [8.0, "Smooth", "pass"],
      [7.5, "Large holes", "pass"],
      [8.1, "Smooth", "pass"],
    ],
    ["rejected", "Holes and thin walls. The batch is on hold."],
  );
  await lot(
    "pump1",
    "pump",
    2,
    "First two for Alder Valley",
    [
      [204, 67, "pass"],
      [201, 68, "pass"],
    ],
    ["accepted", "Quiet and strong", true],
  );
  await lot(
    "pump2",
    "pump",
    2,
    "Waiting for the second look",
    [
      [198, 70, "pass"],
      [203, 69, "pass"],
    ],
    ["accepted", null],
  );
  await lot("seal1", "seal", 20, "SW-0966", [
    [25.0, "pass"],
    [25.01, "pass"],
  ]);
  await lot("blade", "impeller", 24, "Work order of today", []);

  await ctx.scene("quality.lists", async (s) => {
    const types = {};
    for (const [key, name] of [
      ["size", "Wrong size"],
      ["surface", "Surface"],
      ["leak", "Leak"],
      ["paper", "Papers missing"],
      ["damage", "Damaged on the way"],
    ]) {
      types[key] = (await s.post("elena", `${root}/issue-types`, { name })).id;
    }
    await s.post("elena", `${root}/issue-templates`, {
      name: "Supplier problem",
      source: "supplier",
      severity: "major",
      actions: [
        { kind: "containment", title: "Put the goods on hold", dueInDays: 1 },
        {
          kind: "root_cause",
          title: "Ask the supplier for the reason",
          dueInDays: 7,
        },
        {
          kind: "verification",
          title: "Check the next two deliveries",
          dueInDays: 45,
        },
      ],
      reviewerIds: ctx.uids("maya"),
    });
    return types;
  });

  const issue = (key, body, story) =>
    ctx.scene(`issue.${key}`, async (s) => {
      const { type, who = "hana", ...rest } = body;
      const made = await s.post(who, `${root}/issues`, {
        projectId: projectId(),
        issueTypeId: type ? ctx.need("quality.lists")[type] : null,
        assigneeIds: ctx.uids("hana"),
        ...rest,
      });
      const id = made.id ?? made.issue?.id;
      const full = await s.get("hana", `/quality/issue/${id}`);
      const result = { id, taskId: full.taskId ?? full.task?.id };
      await story?.(s, id, full, result);
      return result;
    });
  const dispose = (s, id, line, disposition, note) =>
    s.put("maya", `/quality/issue/${id}/lines/${line.id}/disposition`, {
      disposition,
      note,
    });

  await issue(
    "casting",
    {
      title: "Holes in the castings of batch IV-3340",
      description:
        "Seven of 24 castings have holes near the flange. Milling opens them and the pump leaks.",
      source: "supplier",
      severity: "major",
      type: "surface",
      quantity: 7,
      dueDate: at(workOffset(4), 16),
      lines: [
        {
          itemId: item("casting"),
          description: "Raw casting with holes",
          lotOrSerial: "IV-3340",
          quantity: 7,
        },
      ],
      actions: [
        {
          kind: "containment",
          title: "Sort the castings that are left",
          dueDate: at(workOffset(-1), 12),
        },
        { kind: "root_cause", title: "Foundry: find out why" },
      ],
    },
    async (s, id, full, result) => {
      await dispose(
        s,
        id,
        full.lineItems[0],
        "return_to_supplier",
        "The foundry pays for the way back.",
      );
      await s.put("hana", `/quality/issue/${id}/supplier`, {
        supplierId: ctx.need("supplier.foundry").id,
      });
      const scar = await s.post("hana", `/quality/issue/${id}/scars`, {
        sections: ["containment", "root_cause", "corrective_action"],
        request:
          "Please tell us by Friday why this happened and how you prevent it.",
        dueDate: day(workOffset(5)),
      });
      result.scar = scar.id ?? scar.scar?.id;
      await s.try("send the request to the supplier", () =>
        s.post("hana", `/quality/scar/${result.scar}/send`),
      );
      await s.post("hana", `/quality/issue/${id}/links`, {
        targetType: "record",
        recordType: "purchase_order",
        recordId: ctx.need("po.cast1").id,
      });
      await s.post("hana", `/quality/issue/${id}/links`, {
        targetType: "reference",
        referenceKind: "receipt_line",
        referenceText: "Delivery note DN-4217",
      });
    },
  );
  await issue(
    "leak",
    {
      title: "Pump leaks after 900 hours at Alder Valley",
      description:
        "The seal seat is a little too flat. Seen on two pumps of last year.",
      source: "customer",
      severity: "critical",
      type: "leak",
      quantity: 2,
      dueDate: at(workOffset(2), 16),
      lines: [
        {
          itemId: item("cp200"),
          description: "Pump from last year",
          lotOrSerial: "CP200-0088",
          quantity: 1,
        },
        {
          itemId: item("cp200"),
          description: "Pump from last year",
          lotOrSerial: "CP200-0091",
          quantity: 1,
        },
      ],
      actions: [
        { kind: "containment", title: "Check the seats of all pumps in stock" },
        { kind: "corrective", title: "Change the drawing of the shaft" },
        {
          kind: "verification",
          title: "500 hours on the bench without a drop",
        },
      ],
    },
    async (s, id, full) => {
      await dispose(
        s,
        id,
        full.lineItems[0],
        "rework",
        "New shaft and new seal.",
      );
      await s.post("maya", `/quality/issue/${id}/links`, {
        targetType: "record",
        recordType: "customer",
        recordId: ctx.need("customer.water").id,
      });
      await s.try("a change from the problem", () =>
        s.post("maya", `/quality/issue/${id}/change-request`, {
          title: "Deeper seal seat, long term",
          reason: "Leaks after 900 hours",
          itemIds: [item("cp200")],
        }),
      );
    },
  );
  await issue(
    "paint",
    {
      title: "Runs in the grey coating",
      source: "internal",
      severity: "minor",
      type: "surface",
      quantity: 3,
      lines: [
        {
          itemId: item("housing"),
          description: "Housing with runs",
          quantity: 3,
        },
      ],
    },
    async (s, id, full, result) => {
      await dispose(s, id, full.lineItems[0], "rework", "Sand and coat again.");
      await s.put(
        "hana",
        `/quality/issue/${id}/lines/${full.lineItems[0].id}/rework-done`,
        { done: true },
      );
      await s.post("hana", `/quality/issue/${id}/close`, {});
      return result;
    },
  );
  await issue(
    "crate",
    {
      title: "Crate broken when it arrived at the dairy",
      source: "customer",
      severity: "minor",
      type: "damage",
      quantity: 1,
      lines: [{ description: "Crate, pump is fine", quantity: 1 }],
    },
    async (s, id, full) => {
      await dispose(
        s,
        id,
        full.lineItems[0],
        "use_as_is",
        "The pump is not damaged.",
      );
      await s.post("hana", `/quality/issue/${id}/close`, {});
    },
  );
  await issue("papers", {
    title: "Certificate missing for steel MM-7734",
    source: "supplier",
    severity: "minor",
    type: "paper",
    quantity: 1,
    dueDate: at(workOffset(-3), 16),
    lines: [
      {
        itemId: item("steel"),
        description: "Bar without a certificate",
        lotOrSerial: "MM-7734",
        quantity: 12,
      },
    ],
  });

  await ctx.scene("gauge.study", async (s) => {
    const caliper = ctx.need("register").caliper1;
    const parts = [24.98, 25.0, 25.02, 24.99, 25.01];
    await s.post("hana", `/quality/gauge/${caliper}/studies`, {
      name: "Three people, five shafts",
      method: "average_range",
      studiedOn: day(-20),
      operators: ["Hana", "Amara", "Leo"],
      partCount: 5,
      trialCount: 2,
      unit: "mm",
      tolerance: 0.1,
      readings: [0, 0.002, -0.002].map((bias, who) =>
        parts.map((size, part) =>
          [0, 1].map(
            (trial) =>
              Math.round(
                (size + bias + ((who + part + trial) % 3) * 0.001) * 1000,
              ) / 1000,
          ),
        ),
      ),
    });
  });

  await documents(ctx, root);
  await risks(ctx, root);
}

async function documents(ctx, root) {
  const document = (key, titleText, kind, text, steps = {}) =>
    ctx.scene(`document.${key}`, async (s) => {
      const page = await s.post(
        "elena",
        `/page/project/${ctx.need("project.qms").id}`,
        {
          title: titleText,
          logoKind: "emoji",
          logoValue: "📘",
          content: text,
        },
      );
      const made = await s.post("hana", `${root}/controlled-documents`, {
        title: titleText,
        kind,
        ownerId: ctx.uid("hana"),
        changeSummary: "First version",
        bodyPageId: page.id,
      });
      const id = made.id ?? made.document?.id;
      const path = `/quality/controlled-document/${id}`;
      const full = await s.get("hana", path);
      const revision = (full.revisions ?? full.document.revisions)[0].id;
      if (steps.interval)
        await s.patch("hana", path, { reviewIntervalMonths: steps.interval });
      if (steps.readers)
        await s.put("hana", `${path}/readers`, {
          userIds: ctx.uids(...steps.readers),
        });
      if (steps.submit === false) return { id };
      await s.post("hana", `${path}/revisions/${revision}/submit`);
      if (steps.back) {
        await s.post("maya", `${path}/revisions/${revision}/send-back`, {
          note: steps.back,
        });
        return { id };
      }
      if (steps.approve === false) return { id };
      await s.post("maya", `${path}/revisions/${revision}/approve`, {});
      for (const who of steps.read ?? []) {
        await s.post(who, `${path}/acknowledge`, { revisionId: revision });
      }
      if (steps.retire) await s.post("maya", `${path}/retire`, {});
      if (steps.next) await s.post("hana", `${path}/revisions`);
      return { id };
    });
  await document(
    "leak",
    "Leak test of finished pumps",
    "procedure",
    "Every pump is tested at **12 bar** for five minutes.\n\n1. Fill and close\n2. Go up slowly\n3. Write down the pressure\n\n> A pump that drops under 11.8 bar goes back to the line.",
    { interval: 12, readers: ["amara", "maya", "viktor"], read: ["amara"] },
  );
  await document(
    "incoming",
    "Checking goods that come in",
    "procedure",
    "What we look at before goods go to the shelf.\n\n- Right item and number\n- Papers\n- Sample as the plan says",
    { interval: 24, readers: ["grace"], read: ["grace"], next: true },
  );
  await document(
    "form",
    "Form: first piece",
    "form",
    "| What | Should be | Is |\n| --- | --- | --- |\n| Diameter | | |\n| Height | | |",
    { approve: false },
  );
  await document(
    "policy",
    "Quality policy",
    "policy",
    "We send out pumps we would put in our own cellar.",
    {
      interval: 36,
      readers: ["elena", "daniel", "maya", "hana", "amara"],
      read: ["elena", "maya"],
    },
  );
  await document(
    "coat",
    "Coating: thickness",
    "specification",
    "60 to 80 µm, measured at three points.",
    { back: "Please add where to measure." },
  );
  await document(
    "press",
    "Working on the old press",
    "work_instruction",
    "The press is gone.",
    { retire: true },
  );
  await document(
    "clean",
    "Cleaning the coating booth",
    "work_instruction",
    "Every Friday at 13:00.",
    { submit: false },
  );
}

async function risks(ctx, root) {
  await ctx.scene("risks", async (s) => {
    for (const [name, kind, likelihood, severity, status, extra] of [
      [
        "Only one foundry for the housing",
        "risk",
        3,
        5,
        "mitigating",
        {
          targetType: "supplier",
          supplierId: ctx.need("supplier.foundry").id,
          description: "A second foundry is being asked for a quote.",
        },
      ],
      [
        "Milling centre 2 is old",
        "risk",
        4,
        4,
        "open",
        {
          targetType: "work_center",
          workCenterId: ctx.need("workcenters").mill2,
        },
      ],
      [
        "Seal seat too flat",
        "risk",
        2,
        5,
        "mitigating",
        { targetType: "item", itemId: ctx.need("item.shaft").id },
      ],
      [
        "Pilot series is late for the fair",
        "risk",
        3,
        3,
        "open",
        { targetType: "project", projectId: ctx.need("project.npd").id },
      ],
      ["Seal kits as a yearly package", "opportunity", 4, 3, "open", {}],
      ["Prices for steel go up", "risk", 3, 2, "accepted", {}],
      ["Paint supplier moves", "risk", 2, 2, "closed", {}],
    ]) {
      await s.post("hana", `${root}/risks`, {
        title: name,
        kind,
        likelihood,
        severity,
        status,
        ownerId: ctx.uid(severity > 3 ? "maya" : "hana"),
        reviewDate: day(severity > 3 ? 14 : 60),
        ...extra,
      });
    }
  });
  await ctx.scene("fmea", async (s) => {
    const made = await s.post("hana", `${root}/fmeas`, {
      title: "Assembly of the CP-200",
      kind: "process",
      itemId: ctx.need("item.cp200").id,
      ownerId: ctx.uid("hana"),
    });
    const id = made.id ?? made.fmea?.id;
    for (const row of [
      {
        failureMode: "Seal is scratched",
        effect: "Leak after weeks",
        cause: "Touched with bare fingers",
        currentControls: "Gloves, look at it",
        severity: 8,
        occurrence: 4,
        detection: 5,
        recommendedAction: "Seal stays in its bag until the last step",
        revisedSeverity: 8,
        revisedOccurrence: 2,
        revisedDetection: 4,
      },
      {
        failureMode: "Bolts too loose",
        effect: "Noise, leak",
        cause: "Wrench not set",
        currentControls: "Torque is written down",
        severity: 7,
        occurrence: 3,
        detection: 3,
      },
      {
        failureMode: "Wrong name plate",
        effect: "Wrong spare part later",
        cause: "Two orders at once",
        currentControls: "Final check",
        severity: 4,
        occurrence: 3,
        detection: 2,
      },
      {
        failureMode: "Bearing pressed crooked",
        effect: "Short life",
        cause: "Pressed on the inner ring",
        currentControls: "None",
        severity: 7,
        occurrence: 2,
        detection: 7,
        recommendedAction: "Tool that only fits the outer ring",
      },
    ]) {
      await s.post("hana", `/quality/fmea/${id}/rows`, row);
    }
    const design = await s.post("hana", `${root}/fmeas`, {
      title: "Housing of the CP-300",
      kind: "design",
      itemId: ctx.need("item.cp300").id,
      ownerId: ctx.uid("nina"),
    });
    await s.post("hana", `/quality/fmea/${design.id ?? design.fmea?.id}/rows`, {
      failureMode: "Wall too thin at the flange",
      effect: "Crack at 16 bar",
      cause: "Casting shifts",
      severity: 9,
      occurrence: 3,
      detection: 4,
    });
  });
}
