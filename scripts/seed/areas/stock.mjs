// Stock: places, what lies there (with batches and dates), limits, cards,
// moves between the sites and counts in every state.

import { SITES } from "../company.mjs";
import { day, workday } from "../lib/dates.mjs";
import { csv } from "../lib/work.mjs";
import { ITEMS } from "./items.mjs";

export const title = "Stock";

// key: [site, code, name, parent, storage types, work center]
const PLACES = {
  receiving: ["plant", "IN", "Goods in"],
  inspection: [
    "plant",
    "QC",
    "Waiting for inspection",
    null,
    [],
    null,
    { nettable: false },
  ],
  reject: [
    "plant",
    "BLK",
    "Blocked goods",
    null,
    [],
    null,
    { nettable: false },
  ],
  store: ["plant", "A", "Main store"],
  a1: ["plant", "A-01", "Shelf A1, small parts", "store", ["shelf"]],
  a2: ["plant", "A-02", "Shelf A2, seals and bearings", "store", ["shelf"]],
  a3: ["plant", "A-03", "Rack A3, motors and castings", "store", ["rack"]],
  bars: ["plant", "B-01", "Bar store", "store", ["rack"]],
  hazard: ["plant", "H-01", "Paint and oil cabinet", null, ["hazard"]],
  lineSide: [
    "plant",
    "L-01",
    "Next to the assembly line",
    null,
    ["shelf"],
    "line",
  ],
  finished: ["plant", "OUT", "Finished pumps"],
  depotIn: ["depot", "DIN", "Depot goods in"],
  d1: ["depot", "D-01", "Depot rack 1", null, ["rack"]],
  d2: ["depot", "D-02", "Depot rack 2, spare parts", null, ["rack"]],
};

// item: [bin, quantity, lots?] (lots: [number, quantity, expires in days]).
// The lots of HISTORY_LOTS are used up by the past four weeks (history.mjs),
// and so is the part of bearings, bolts, crates and labels its pumps take.
export const HISTORY_LOTS = {
  casting: "IV-3288",
  motor: "BM-11790",
  seal: "SW-0885",
  oring: "SW-O-530",
  steel: "MM-7702",
  alu: "MM-7768",
  paint: "LC-2274",
  impeller: "IM-2377",
  shaft: "SH-2371",
  housing: "HS-2374",
  sealkit: "SK-2379",
};
const OPENING = {
  casting: [
    "a3",
    null,
    [
      ["IV-3288", 540, null],
      ["IV-3301", 40, null],
      ["IV-3340", 24, null],
    ],
  ],
  motor: [
    "a3",
    null,
    [
      ["BM-11790", 48, null],
      ["BM-11870", 30, null],
      ["BM-12044", 12, null],
    ],
  ],
  seal: [
    "a2",
    null,
    [
      ["SW-0885", 1200, 400],
      ["SW-0918", 60, 420],
      ["SW-0777", 8, -6],
    ],
  ],
  oring: [
    "a2",
    null,
    [
      ["SW-O-530", 3370, 280],
      ["SW-O-551", 900, 300],
    ],
  ],
  bearing: ["a2", 276],
  bolt: ["a1", 5584],
  steel: [
    "bars",
    null,
    [
      ["MM-7702", 308, null],
      ["MM-7734", 120, null],
    ],
  ],
  alu: [
    "bars",
    null,
    [
      ["MM-7768", 2520, null],
      ["MM-7801", 520, null],
    ],
  ],
  paint: [
    "hazard",
    null,
    [
      ["LC-2274", 81, 90],
      ["LC-2291", 18, 12],
      ["LC-2340", 25, 160],
    ],
  ],
  oil: ["hazard", 140],
  grease: ["hazard", 6],
  crate: ["finished", 83],
  label: ["a1", 448],
  frame: ["a3", 5],
  cutter: ["a1", 14],
  wrench: ["a1", 3],
  control: [
    "a3",
    null,
    [
      ["KC-40021", 1],
      ["KC-40022", 1],
      ["KC-40023", 1],
    ],
  ],
  impeller: [
    "lineSide",
    null,
    [
      ["IM-2377", 48, null],
      ["IM-2401", 14, null],
    ],
  ],
  shaft: [
    "lineSide",
    null,
    [
      ["SH-2371", 48, null],
      ["SH-2388", 16, null],
    ],
  ],
  housing: [
    "lineSide",
    null,
    [
      ["HS-2374", 48, null],
      ["HS-2390", 12, null],
    ],
  ],
  sealkit: [
    "lineSide",
    null,
    [
      ["SK-2379", 48, 350],
      ["SK-2395", 30, 380],
    ],
  ],
};

const DEPOT = {
  sealkit: ["d2", null, [["SK-2360", 40, 300]]],
  bearing: ["d2", 60],
  filter: ["d1", 48],
  impeller: ["d2", null, [["IM-2380", 10, null]]],
};

const REASONS = {
  damaged: "Damaged in the store",
  found: "Found again",
  sample: "Taken as a sample",
};

const NUMBERS = Object.fromEntries(
  Object.entries(ITEMS).map(([key, [number]]) => [key, number]),
);

export async function run(ctx) {
  const inv = `/inventory/${ctx.id}`;
  const item = (key) => ctx.need(`item.${key}`).id;

  await ctx.scene("bins", async (s) => {
    for (const name of ["shelf", "rack", "hazard"]) {
      await s.try(`the storage type ${name}`, () =>
        s.post("elena", `${inv}/storage-types`, { name }),
      );
    }
    const sites = ctx.need("sites");
    const made = {};
    for (const [
      key,
      [site, code, name, parent, storageTypes, center, extra],
    ] of Object.entries(PLACES)) {
      made[key] = (
        await s.post("elena", `${inv}/locations`, {
          siteId: sites[site],
          code,
          name,
          parentId: parent ? made[parent] : null,
          storageTypes: storageTypes ?? [],
          workCenterId: center ? ctx.need("workcenters")[center] : null,
          ...extra,
        })
      ).id;
    }
    await s.patch("elena", `${inv}/site-settings/${sites.plant}`, {
      receivingBinId: made.receiving,
      inspectionBinId: made.inspection,
      rejectBinId: made.reject,
    });
    await s.patch("elena", `${inv}/site-settings/${sites.depot}`, {
      receivingBinId: made.depotIn,
    });
    return made;
  });
  await ctx.scene("stock.rules", async (s) => {
    for (const name of Object.values(REASONS)) {
      await s.post("elena", `${inv}/reasons`, { kind: "adjust", name });
    }
    await s.post("elena", `${inv}/storage-rules`, {
      name: "Paint belongs in the cabinet",
      itemId: item("paint"),
      storageTypes: ["hazard"],
      severity: "warn",
    });
    await s.patch("elena", `/lots/${ctx.id}/settings`, {
      expiredPolicy: "block_with_reason",
      nearExpiryDays: 30,
    });
    await s.patch("elena", `/lots/${ctx.id}/items/${item("paint")}/settings`, {
      shelfLifeMode: "on_receipt",
      shelfLifeDays: 180,
      nearExpiryDays: 21,
    });
    await s.put(
      "elena",
      `/lots/${ctx.id}/items/${item("casting")}/properties`,
      {
        properties: [
          { label: "Heat number", type: "text", required: false },
          { label: "Hardness (HB)", type: "number", required: false },
        ],
      },
    );
  });

  const opening = (site, rows, when) =>
    ctx.scene(`stock.opening.${site}`, async (s) => {
      const lines = Object.entries(rows).flatMap(
        ([key, [place, quantity, lots]]) =>
          (lots ?? [[null, quantity, null]]).map(
            ([number, amount, expires]) => [
              NUMBERS[key],
              SITES[site].code,
              PLACES[place][1],
              amount,
              number,
              typeof expires === "number" ? day(expires) : "",
            ],
          ),
      );
      const result = await s.post("daniel", `${inv}/stock/opening-import`, {
        csv: csv([
          ["item", "site", "location", "quantity", "lot", "expires_on"],
          ...lines,
        ]),
        dryRun: false,
        fileName: `Opening stock ${SITES[site].name}.csv`,
        postingDate: day(when),
      });
      if (result.problemCount) throw new Error(result.problems[0].message);
      return true;
    });
  await opening("plant", OPENING, -60);
  await opening("depot", DEPOT, -58);

  await ctx.scene("stock.levels", async (s) => {
    const { plant, depot } = ctx.need("sites");
    const bins = ctx.need("bins");
    // Bolts and bearings are fine, grease and frames are low, crates close.
    for (const [key, site, min, max, reorder, lead, bin] of [
      ["bolt", plant, 2000, 8000, 5000, 3, "a1"],
      ["bearing", plant, 60, 300, 200, 5, "a2"],
      ["grease", plant, 10, 25, 15, 4, "hazard"],
      ["frame", plant, 6, 12, 10, 21, "a3"],
      ["crate", plant, 30, 120, 100, 8, "finished"],
      ["seal", plant, 40, 150, 100, 10, "a2"],
      ["motor", plant, 20, 80, 50, 14, "a3"],
      ["casting", plant, 25, 100, 50, 28, "a3"],
      ["oil", plant, 60, 200, 100, 4, "hazard"],
      ["sealkit", depot, 50, 120, 60, 6, "d2"],
      ["filter", depot, 20, 80, 40, 10, "d1"],
    ]) {
      await s.patch("daniel", `${inv}/stock/items/${item(key)}/sites/${site}`, {
        minQuantity: String(min),
        maxQuantity: String(max),
        reorderQuantity: String(reorder),
        leadTimeDays: lead,
        defaultBinId: bins[bin],
        ...(key === "casting" || key === "seal"
          ? { inspectOnReceipt: true }
          : {}),
      });
    }
  });

  await ctx.scene("stock.kanban", async (s) => {
    const { plant } = ctx.need("sites");
    const bins = ctx.need("bins");
    const cards = [];
    for (const body of [
      {
        itemId: item("bolt"),
        binId: bins.lineSide,
        fromBinId: bins.a1,
        quantity: "500",
        action: "transfer",
      },
      {
        itemId: item("bearing"),
        binId: bins.lineSide,
        fromBinId: bins.a2,
        quantity: "40",
        action: "transfer",
      },
      {
        itemId: item("crate"),
        binId: bins.finished,
        quantity: "50",
        action: "purchase",
        supplierId: ctx.need("supplier.fasteners").id,
      },
      {
        itemId: item("oil"),
        binId: bins.hazard,
        quantity: "60",
        action: "task",
        projectId: ctx.need("project.plant").id,
      },
      {
        itemId: item("sealkit"),
        binId: bins.lineSide,
        quantity: "20",
        action: "make",
      },
    ]) {
      const card = await s.try("a kanban card", () =>
        s.post("daniel", `${inv}/kanban`, { siteId: plant, ...body }),
      );
      if (card) cards.push(card.id);
    }
    for (const id of cards.slice(0, 2)) {
      await s.try("scan a kanban card", () =>
        s.post("grace", `${inv}/kanban/${id}/scan`),
      );
    }
    return cards;
  });

  await ctx.scene("stock.moves", async (s) => {
    const { plant, depot } = ctx.need("sites");
    const bins = ctx.need("bins");
    const list = (await s.get("daniel", `${inv}/reasons`)).reasons;
    const reasons = Object.fromEntries(
      Object.entries(REASONS).map(([key, name]) => [
        key,
        list.find((row) => row.name === name)?.id,
      ]),
    );
    await s.post("grace", `${inv}/moves`, {
      itemId: item("bearing"),
      siteId: plant,
      fromBinId: bins.a2,
      toBinId: bins.lineSide,
      quantity: "24",
      comment: "For the week",
    });
    await s.post("grace", `${inv}/moves`, {
      itemId: item("bolt"),
      siteId: plant,
      fromBinId: bins.a1,
      toBinId: bins.lineSide,
      quantity: "400",
    });
    await s.post("daniel", `${inv}/adjustments`, {
      itemId: item("crate"),
      siteId: plant,
      binId: bins.finished,
      mode: "remove",
      quantity: "3",
      reasonId: reasons.damaged,
      note: "Fork lift was faster.",
    });
    await s.post("daniel", `${inv}/adjustments`, {
      itemId: item("bearing"),
      siteId: plant,
      binId: bins.a2,
      mode: "add",
      quantity: "4",
      reasonId: reasons.found,
    });
    const write = async (body, { post, submit } = {}) => {
      const document = await s.post("daniel", `${inv}/documents`, body);
      if (submit)
        await s.post("daniel", `${inv}/documents/${document.id}/submit`);
      if (post)
        await s.post("daniel", `${inv}/documents/${document.id}/post`, {
          postingDate: post,
        });
      return document.id;
    };
    const lots = async (key, bin) => {
      const answer = await s.get("daniel", `/lots/${ctx.id}/lots`, {
        itemId: item(key),
      });
      const lot = (answer.lots ?? answer.items ?? [])[0];
      return { lot: lot?.id, bin: bins[bin] };
    };
    // On its way to the depot, one that arrived, one still being written.
    await s.try("a transfer on its way", async () => {
      const { lot } = await lots("sealkit", "lineSide");
      await write(
        {
          kind: "transfer",
          siteId: plant,
          toSiteId: depot,
          reference: "Van, Tuesday",
          lines: [
            {
              itemId: item("bearing"),
              quantity: "20",
              fromBinId: bins.a2,
              toBinId: bins.d2,
            },
            {
              itemId: item("bolt"),
              quantity: "300",
              fromBinId: bins.a1,
              toBinId: bins.d2,
            },
          ],
        },
        { post: day(-1) },
      );
      return lot;
    });
    await s.try("a transfer that arrived", async () => {
      const id = await write(
        {
          kind: "transfer",
          siteId: plant,
          toSiteId: depot,
          reference: "Van, last week",
          lines: [
            {
              itemId: item("label"),
              quantity: "50",
              fromBinId: bins.a1,
              toBinId: bins.d2,
            },
          ],
        },
        { post: workday(-7) },
      );
      const document = await s.get("daniel", `${inv}/documents/${id}`);
      if ((document.document ?? document).status !== "posted") return;
      await s.post("daniel", `${inv}/documents/${id}/receive`, {
        postingDate: workday(-6),
      });
    });
    await write({
      kind: "adjustment",
      siteId: plant,
      reference: "Cupboard tidy-up",
      notes: "Please check before booking.",
      lines: [
        {
          itemId: item("cutter"),
          quantity: "2",
          direction: "out",
          fromBinId: bins.a1,
          reasonId: reasons.damaged,
        },
      ],
    });
    await s.try("a voided document", async () => {
      const id = await write(
        {
          kind: "adjustment",
          siteId: plant,
          reference: "Wrong shelf",
          lines: [
            {
              itemId: item("label"),
              quantity: "10",
              direction: "out",
              fromBinId: bins.a1,
              reasonId: reasons.sample,
            },
          ],
        },
        { post: day(-3) },
      );
      await s.post("daniel", `${inv}/documents/${id}/void`, {
        reason: "Booked on the wrong shelf",
      });
    });
    await write(
      {
        kind: "shipment",
        purpose: "sample",
        siteId: plant,
        reference: "Trade school",
        partnerName: "Fernhollow Trade School",
        lines: [{ itemId: item("bearing"), quantity: "2", fromBinId: bins.a2 }],
      },
      { post: day(-9) },
    );
  });

  await ctx.scene("stock.units", async (s) => {
    const { depot } = ctx.need("sites");
    const bins = ctx.need("bins");
    await s.put("elena", `${inv}/units/settings`, { companyPrefix: "4012345" });
    const pallet = await s.post("grace", `${inv}/units`, {
      kind: "pallet",
      siteId: depot,
      binId: bins.d1,
      note: "Filters for the spring",
    });
    await s.post("grace", `${inv}/units/${pallet.id}/contents`, {
      itemId: item("filter"),
      quantity: "24",
    });
    const box = await s.post("grace", `${inv}/units`, {
      kind: "box",
      siteId: depot,
      binId: bins.d2,
      note: "Bearings, ready for service",
    });
    await s.post("grace", `${inv}/units/${box.id}/contents`, {
      itemId: item("bearing"),
      quantity: "20",
    });
    await s.post("grace", `${inv}/units/${box.id}/status`, {
      status: "closed",
    });
    await s.post("grace", `${inv}/units`, {
      kind: "box",
      siteId: depot,
      binId: bins.d2,
      note: "Empty box",
    });
  });

  await ctx.scene("stock.counts", async (s) => {
    const { plant, depot } = ctx.need("sites");
    const bins = ctx.need("bins");
    const count = (name, siteId, binIds, extra = {}) =>
      s.post("daniel", `${inv}/counts`, {
        name,
        siteId,
        scope: { binIds },
        ...extra,
      });
    const enter = (id, key, bin, quantity) =>
      s.post("grace", `${inv}/counts/${id}/entries`, {
        itemId: item(key),
        binId: bins[bin],
        quantity: String(quantity),
      });
    const done = await count("Cabinet, last month", plant, [bins.hazard], {
      scope: { binIds: [bins.hazard], itemIds: [item("oil"), item("grease")] },
    });
    await s.post("daniel", `${inv}/counts/${done.id}/start`);
    await enter(done.id, "oil", "hazard", 138);
    await enter(done.id, "grease", "hazard", 6);
    await s.post("daniel", `${inv}/counts/${done.id}/confirm`);
    await s.post("daniel", `${inv}/counts/${done.id}/post`);
    const review = await count("Depot rack 1", depot, [bins.d1]);
    await s.post("daniel", `${inv}/counts/${review.id}/start`);
    await enter(review.id, "filter", "d1", 45);
    await s.post("daniel", `${inv}/counts/${review.id}/confirm`);
    const running = await count("Shelf A1, small parts", plant, [bins.a1], {
      blind: true,
      notes: "Count twice if it is not a round number.",
    });
    await s.post("daniel", `${inv}/counts/${running.id}/start`);
    await enter(running.id, "cutter", "a1", 13);
    await count("Main store before the holidays", plant, [bins.store]);
    return { running: running.id };
  });

  await ctx.scene("stock.lots", async (s) => {
    const lot = async (key, number) => {
      const answer = await s.get("daniel", `/lots/${ctx.id}/lots`, {
        itemId: item(key),
        limit: 100,
      });
      return (answer.lots ?? answer.items).find((row) => row.number === number);
    };
    const old = await lot("seal", "SW-0777");
    await s.try("reject an old batch", () =>
      s.post("hana", `/lots/${ctx.id}/lots/${old.id}/reject`, {
        reason: "Past its date",
      }),
    );
    const casting = await lot("casting", "IV-3340");
    await s.post("hana", `/lots/${ctx.id}/lots/${casting.id}/hold`, {
      reason: "Two castings with small holes. Waiting for the foundry.",
    });
    const motor = await lot("motor", "BM-11870");
    const held = await s.post("hana", `/lots/${ctx.id}/lots/${motor.id}/hold`, {
      reason: "Name plates look wrong",
    });
    await s.try("release a hold", async () => {
      const detail = await s.get("hana", `/lots/${ctx.id}/lots/${motor.id}`);
      const hold = (held.holds ?? detail.holds)[0];
      await s.post(
        "hana",
        `/lots/${ctx.id}/lots/${motor.id}/holds/${hold.id}/release`,
        { note: "Plates are fine, new design." },
      );
    });
    await s.try("split a batch", () =>
      s.post("daniel", `/lots/${ctx.id}/lots/${motor.id}/split`, {
        siteId: ctx.need("sites").plant,
        binId: ctx.need("bins").a3,
        quantity: "5",
        number: "BM-11870-S",
      }),
    );
    return { casting: casting.id };
  });
}
