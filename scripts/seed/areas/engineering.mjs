// Pictures, drawings and a 3D model on the items, the configurable booster
// set, materials and substances, labels and printers, signatures.

import { day } from "../lib/dates.mjs";
import { attachToRecord, attachToTask } from "../lib/files.mjs";
import { itemPicture, pumpModel, shaftDrawing } from "../lib/pictures.mjs";

export const title = "Drawings, configurator, labels";

const PICTURES = {
  cp200: "pump",
  cp300: "pump",
  oldpump: "pump",
  bs400: "set",
  impeller: "impeller",
  shaft: "shaft",
  housing: "housing",
  casting: "housing",
  sealkit: "ring",
  seal: "ring",
  oring: "ring",
  bearing: "ring",
  motor: "motor",
  crate: "crate",
};

export async function run(ctx) {
  const item = (key) => ctx.need(`item.${key}`).id;

  const storage = await ctx.scene("files.items", async (s) => {
    const drawn = new Map();
    for (const [key, kind] of Object.entries(PICTURES)) {
      if (!drawn.has(kind)) drawn.set(kind, itemPicture(kind));
      const file = await attachToRecord(s, ctx, "maya", `item/${item(key)}`, {
        fileName: `${key}.png`,
        contentType: "image/png",
        bytes: drawn.get(kind),
        kind: "thumbnail",
      });
      const fileId = file.id ?? file.file?.id;
      await s.try("the picture of an item", () =>
        s.patch("maya", `/items/item/${item(key)}`, {
          thumbnailFileId: fileId,
        }),
      );
    }
  });
  if (storage) {
    await ctx.scene("files.engineering", async (s) => {
      const model = await attachToRecord(
        s,
        ctx,
        "maya",
        `item/${item("cp200")}`,
        {
          fileName: "CP-200.stl",
          contentType: "application/octet-stream",
          bytes: pumpModel(),
        },
      );
      const drawing = await attachToRecord(
        s,
        ctx,
        "maya",
        `item/${item("shaft")}`,
        {
          fileName: "SH-25 rev A.pdf",
          contentType: "application/pdf",
          bytes: shaftDrawing(),
        },
      );
      const fileId = drawing.id ?? drawing.file?.id;
      await s.patch(
        "maya",
        `/workspace/${ctx.id}/records/item/${item("shaft")}/files/${fileId}`,
        { role: "drawing", revisionLabel: "A", released: true },
      );
      return { model: model.id ?? model.file?.id, drawing: fileId };
    });
    await ctx.scene("drawing.shaft", async (s) => {
      const made = await s.post("hana", `/drawings/workspace/${ctx.id}`, {
        title: "Pump shaft 25 mm",
        itemId: item("shaft"),
        revisionLabel: "A",
        unit: "mm",
        toleranceClass: "m",
        source: {
          recordType: "item",
          recordId: item("shaft"),
          fileId: ctx.need("files.engineering").drawing,
        },
      });
      const id = made.id ?? made.drawing?.id;
      const read = await s.post("hana", `/drawings/${id}/read`);
      const full = await s.get("hana", `/drawings/${id}`);
      const open = (full.balloons ?? read.balloons ?? []).filter(
        (row) => row.status === "proposed" || row.state === "proposed",
      );
      if (open.length) {
        await s.post("hana", `/drawings/${id}/balloons/decide`, {
          accept: open.slice(0, 4).map((row) => row.id),
        });
      }
      return { id };
    });
    await ctx.scene("files.tasks", async (s) => {
      for (const [who, taskId, filename, bytes, contentType] of [
        [
          "nina",
          ctx.need("task.npd.design").id,
          "housing-front.png",
          itemPicture("housing"),
          "image/png",
        ],
        [
          "nina",
          ctx.need("task.web.finder").id,
          "finder-picture.png",
          itemPicture("set"),
          "image/png",
        ],
        [
          "maya",
          ctx.need("task.npd.test2").id,
          "shaft-drawing.pdf",
          shaftDrawing(),
          "application/pdf",
        ],
        [
          "daniel",
          ctx.need("task.app.scan").id,
          "test-list.csv",
          Buffer.from("Phone,Works\nSmall,yes\nOld,no\n"),
          "text/csv",
        ],
      ]) {
        await attachToTask(s, ctx, who, taskId, {
          filename,
          contentType,
          bytes,
        });
      }
    });
  }

  await ctx.scene("configurator.bs400", async (s) => {
    const path = `/configurator/item/${item("bs400")}`;
    await s.post("maya", path);
    const groups = {};
    for (const [key, name, position] of [
      ["water", "Water", 0],
      ["options", "Options", 1],
    ]) {
      const answer = await s.put("maya", `${path}/groups`, { name, position });
      groups[key] =
        answer.groups?.find((group) => group.name === name)?.id ?? answer.id;
    }
    for (const parameter of [
      {
        key: "pressure",
        label: "Pressure",
        type: "number",
        groupId: groups.water,
        unit: "bar",
        min: "2",
        max: "10",
        defaultValue: "6",
        required: true,
        position: 0,
      },
      {
        key: "liquid",
        label: "Liquid",
        type: "choice",
        groupId: groups.water,
        options: ["Water", "Coolant", "Milk"],
        defaultValue: "Water",
        required: true,
        position: 1,
      },
      {
        key: "spare",
        label: "Spare seal kits",
        type: "number",
        groupId: groups.options,
        min: "0",
        max: "10",
        defaultValue: "0",
        help: "One kit lasts about 8,000 hours.",
        position: 2,
      },
      {
        key: "blue",
        label: "Food safe blue coating",
        type: "boolean",
        groupId: groups.options,
        defaultValue: "false",
        position: 3,
      },
    ]) {
      await s.put("maya", `${path}/parameters`, parameter);
    }
  });
  await ctx.scene("configurator.rules", async (s) => {
    const path = `/configurator/item/${item("bs400")}`;
    for (const rule of [
      {
        kind: "line",
        label: "Spare seal kits",
        componentItemId: item("sealkit"),
        expressions: { when: "spare > 0", quantity: "spare" },
      },
      {
        kind: "price",
        label: "Blue coating",
        expressions: { when: "blue", amount: "340" },
      },
      {
        kind: "price",
        label: "Spare seal kits",
        expressions: { when: "spare > 0", amount: "spare * 29" },
      },
    ]) {
      await s.try(`the rule ${rule.label}`, () =>
        s.put("elena", `${path}/rules`, rule),
      );
    }
  });
  await ctx.scene("materials", async (s) => {
    const root = `/configurator/${ctx.id}`;
    const ids = {};
    for (const [key, kind, code, name, parent] of [
      ["steel", "substance", "SS", "Stainless steel"],
      ["alu", "substance", "AL", "Aluminium"],
      ["bar", "form", "RB", "Round bar"],
      ["cast", "form", "CA", "Casting"],
      ["g316", "grade", "316", "316L", "steel"],
      ["g6082", "grade", "6082", "6082 T6", "alu"],
      ["plain", "finish", "PL", "Plain", "steel"],
      ["d30", "dimension", "30", "30 mm", "bar"],
      ["d125", "dimension", "125", "125 mm", "bar"],
    ]) {
      const answer = await s.put("elena", `${root}/materials`, {
        kind,
        code,
        name,
        parentId: parent ? ids[parent] : null,
      });
      ids[key] = answer.find(
        (row) => row.code === code && row.kind === kind,
      ).id;
    }
    await s.put("maya", `/configurator/item/${item("steel")}/material`, {
      substanceId: ids.steel,
      formId: ids.bar,
      gradeId: ids.g316,
      finishId: ids.plain,
      dimensionId: ids.d30,
    });
    await s.put("maya", `/configurator/item/${item("alu")}/material`, {
      substanceId: ids.alu,
      formId: ids.bar,
      gradeId: ids.g6082,
      dimensionId: ids.d125,
    });
    const lead = await s.put("elena", `${root}/substances`, {
      regulation: "rohs",
      name: "Lead",
      casNumber: "7439-92-1",
    });
    const leadId = lead.find((row) => row.name === "Lead").id;
    for (const body of [
      {
        regulation: "rohs",
        itemId: item("motor"),
        status: "compliant",
        validUntil: day(300),
        note: "Letter of the maker",
      },
      {
        regulation: "rohs",
        itemId: item("bearing"),
        status: "exempt",
        exemption: "6(c)",
        validUntil: day(-20),
        substances: [{ substanceId: leadId, ppm: "1800" }],
      },
      {
        regulation: "reach",
        supplierId: ctx.need("supplier.coatings").id,
        status: "unknown",
        note: "Asked again on Monday",
      },
    ]) {
      await s.put("elena", `${root}/declarations`, body);
    }
  });
  await ctx.scene("ebom", async (s) => {
    const path = `/configurator/item/${item("cp300")}/ebom`;
    for (const [part, quantity, reference] of [
      ["shaft", 1, "10"],
      ["sealkit", 1, "20"],
      ["motor", 1, "30"],
      ["bearing", 2, "40"],
      ["bolt", 10, "50"],
    ]) {
      await s.post("maya", `${path}/lines`, {
        componentItemId: item(part),
        quantity: String(quantity),
        reference,
      });
    }
  });

  await ctx.scene("ebom.review", async (s) => {
    // The plant built its list from this one; then the designer added a part.
    const path = `/configurator/item/${item("cp300")}/ebom`;
    await s.post("maya", `${path}/build`);
    await s.post("maya", `${path}/lines`, {
      componentItemId: item("label"),
      quantity: "1",
      reference: "60",
    });
  });

  await ctx.scene("printing", async (s) => {
    const root = `/printing/workspace/${ctx.id}`;
    await s.post("elena", `${root}/label-templates`, {
      name: "Shelf label, large",
      kind: "bin",
      widthMm: 100,
      heightMm: 50,
    });
    const box = await s.post("elena", `${root}/label-templates`, {
      name: "Box label",
      kind: "item",
      widthMm: 80,
      heightMm: 40,
    });
    await s.put("elena", `${root}/items/${item("filter")}/gtins`, {
      gtins: ["04012345000016"],
    });
    return { box: box.id ?? box.template?.id };
  });
  // Switched off on purpose: a label must never come out of a real printer.
  await ctx.scene("printers", async (s) => {
    const root = `/printing/workspace/${ctx.id}`;
    await s.put("elena", `${root}/settings`, {
      allowedHosts: ["10.255.255.10", "10.255.255.11"],
    });
    for (const [name, host, dpi, labelKinds] of [
      ["Goods in", "10.255.255.10", 203, ["item", "lot", "bin"]],
      ["Shipping", "10.255.255.11", 300, ["shipping", "handling_unit"]],
    ]) {
      await s.post("elena", `${root}/printers`, {
        name,
        host,
        dpi,
        siteId: ctx.need("sites").plant,
        labelKinds,
        active: false,
      });
    }
  });
  await ctx.scene("layouts", async (s) => {
    for (const [document, footerText] of [
      ["quote", "Fernhollow Pumps, 12 Mill Road, Fernhollow"],
      ["invoice", "Thank you. Please pay without deduction."],
    ]) {
      await s.put(
        "elena",
        `/printing/workspace/${ctx.id}/pdf-templates/${document}`,
        { accent: "green", footerText },
      );
    }
  });
}
