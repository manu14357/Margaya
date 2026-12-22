import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  pageTable,
  recordEventTable,
  registerItemTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import { purchasingScene } from "./helpers/purchasing";

// Smaller Quality pieces: the gauge type list, copying a controlled
// document, opportunities on the risk register, and an inspection plan's
// parameters and instructions as the lot shows them.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await purchasingScene({
    apps: ["items", "purchasing", "inventory", "quality"],
  });
  const w = `/quality/workspace/${s.workspaceId}`;
  const asset = async (code: string) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({ workspaceId: s.workspaceId, kind: "asset", name: code, code })
      .returning();
    return `/quality/gauge/${row?.id}`;
  };
  return { ...s, w, asset };
}

describe("gauge types", () => {
  it("are managed in the settings and picked on gauges", async () => {
    const s = await scene();
    const types = `${s.w}/gauge-types`;

    // Only who may change the settings adds types; members can't.
    expect(
      (await s.request(s.member, "POST", types, { name: "Caliper" })).status,
    ).toBe(403);
    const caliper = await s.ok(s.owner, "POST", types, { name: "Caliper" });
    const cmm = await s.ok(s.owner, "POST", types, { name: "CMM" });
    expect(caliper).toMatchObject({ name: "Caliper", gaugeCount: 0 });
    expect(
      (await s.request(s.owner, "POST", types, { name: "caliper" })).status,
    ).toBe(409);
    // Viewers see the list (gauge:read); a stranger doesn't.
    const seen = await s.ok(s.viewer, "GET", types);
    expect(seen.types.map((row: { name: string }) => row.name)).toEqual([
      "Caliper",
      "CMM",
    ]);
    expect((await s.request(s.stranger, "GET", types)).status).not.toBe(200);
    expect(
      (
        await s.request(s.stranger, "PATCH", `/quality/gauge-type/${cmm.id}`, {
          archived: true,
        })
      ).status,
    ).toBe(404);

    // A gauge takes a type; the list filters by it and counts it.
    const one = await s.asset("CAL-1");
    const two = await s.asset("CMM-1");
    const made = await s.ok(s.owner, "PUT", one, {
      calibrationIntervalDays: 365,
      gaugeTypeId: caliper.id,
    });
    expect(made.gaugeType).toEqual({ id: caliper.id, name: "Caliper" });
    await s.ok(s.owner, "PUT", two, { calibrationIntervalDays: 365 });
    const filtered = await s.ok(
      s.viewer,
      "GET",
      `${s.w}/gauges?typeId=${caliper.id}`,
    );
    expect(filtered.gauges).toHaveLength(1);
    const counted = await s.ok(s.owner, "GET", types);
    expect(counted.types[0]).toMatchObject({ name: "Caliper", gaugeCount: 1 });

    // The history names the type, not its id.
    await s.ok(s.owner, "PUT", two, { gaugeTypeId: cmm.id });
    const [logged] = await db
      .select({ changes: recordEventTable.changes })
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.recordId, two.split("/").at(-1) ?? ""),
          eq(recordEventTable.action, "updated"),
        ),
      );
    expect(logged?.changes).toMatchObject({ gaugeType: "CMM" });

    // Archived: kept on its gauge, not offered, not given to another one.
    await s.ok(s.owner, "PATCH", `/quality/gauge-type/${caliper.id}`, {
      archived: true,
    });
    expect((await s.ok(s.owner, "GET", types)).types).toHaveLength(1);
    expect(
      (await s.ok(s.owner, "GET", `${types}?includeArchived=true`)).types,
    ).toHaveLength(2);
    expect((await s.ok(s.owner, "GET", one)).gaugeType?.name).toBe("Caliper");
    const refused = await s.request(s.owner, "PUT", two, {
      gaugeTypeId: caliper.id,
    });
    expect(refused.status).toBe(400);

    // A type of another workspace is refused too.
    const other = await scene();
    const foreign = await other.ok(
      other.owner,
      "POST",
      `${other.w}/gauge-types`,
      { name: "Height gauge" },
    );
    expect(
      (await s.request(s.owner, "PUT", two, { gaugeTypeId: foreign.id }))
        .status,
    ).toBe(400);
    // Members can't set a type: they can't edit gauges.
    expect(
      (await s.request(s.member, "PUT", one, { gaugeTypeId: null })).status,
    ).toBe(403);
  });
});

describe("copying a controlled document", () => {
  it("makes a new draft with the same kind, interval and page", async () => {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const [page] = await db
      .insert(pageTable)
      .values({
        workspaceId: s.workspaceId,
        title: "Cleaning steps",
        ownerId: s.owner.id,
        projectId: project?.id,
      })
      .returning();
    const original = await s.ok(
      s.member,
      "POST",
      `${s.w}/controlled-documents`,
      { title: "Cleaning procedure", kind: "form", bodyPageId: page?.id },
    );
    const path = `/quality/controlled-document/${original.id}`;
    await s.ok(s.owner, "PATCH", path, { reviewIntervalMonths: 12 });

    // Viewers can't copy (no controlled_document:create); strangers see none.
    expect((await s.request(s.viewer, "POST", `${path}/copy`, {})).status).toBe(
      403,
    );
    expect(
      (await s.request(s.stranger, "POST", `${path}/copy`, {})).status,
    ).toBe(404);

    const copy = await s.ok(s.member, "POST", `${path}/copy`, {});
    expect(copy.id).not.toBe(original.id);
    expect(copy.number).not.toBe(original.number);
    expect(copy).toMatchObject({
      title: "Cleaning procedure (copy)",
      kind: "form",
      state: "draft",
    });
    expect(copy.review.intervalMonths).toBe(12);
    expect(copy.owner?.id).toBe(s.member.id);
    expect(copy.revisions).toHaveLength(1);
    expect(copy.revisions[0].body).toMatchObject({
      kind: "page",
      id: page?.id,
    });
    const [history] = await db
      .select({
        action: recordEventTable.action,
        changes: recordEventTable.changes,
      })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, copy.id));
    expect(history).toMatchObject({
      action: "copied",
      changes: { fromId: original.id, fromNumber: original.number },
    });

    // A title of its own, and no text.
    const bare = await s.ok(s.owner, "POST", `${path}/copy`, {
      title: "Cleaning form B",
      bodyPageId: null,
    });
    expect(bare.title).toBe("Cleaning form B");
    expect(bare.revisions[0].body).toBeNull();
  });
});

describe("opportunities on the risk register", () => {
  it("keeps a type, filters by it and logs a change", async () => {
    const s = await scene();
    const risks = `${s.w}/risks`;
    const risk = await s.ok(s.member, "POST", risks, { title: "Late resin" });
    expect(risk.kind).toBe("risk");
    const chance = await s.ok(s.member, "POST", risks, {
      title: "Second source cuts lead time",
      kind: "opportunity",
      likelihood: 4,
      severity: 5,
    });
    expect(chance).toMatchObject({ kind: "opportunity", score: 20 });
    expect(
      (await s.request(s.member, "POST", risks, { title: "x", kind: "maybe" }))
        .status,
    ).toBe(400);
    expect(
      (await s.request(s.viewer, "POST", risks, { title: "Viewer's" })).status,
    ).toBe(403);

    const only = await s.ok(s.viewer, "GET", `${risks}?kind=opportunity`);
    expect(only.risks.map((row: { id: string }) => row.id)).toEqual([
      chance.id,
    ]);

    await s.ok(s.member, "PATCH", `/quality/risk/${risk.id}`, {
      kind: "opportunity",
    });
    const [changed] = await db
      .select({ changes: recordEventTable.changes })
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.recordId, risk.id),
          eq(recordEventTable.action, "updated"),
        ),
      );
    expect(changed?.changes).toMatchObject({
      kind: { old: "risk", new: "opportunity" },
    });
  });
});

describe("inspection plan parameters and instructions", () => {
  it("are saved, carried to the next revision and shown on lots", async () => {
    const s = await scene();
    const itemId = await s.item("SHAFT-1");
    const plans = `${s.w}/inspection-plans`;
    const base = {
      name: "Shaft check",
      usage: "final",
      itemId,
      samplingRule: "first_n",
      sampleCount: 2,
      characteristics: [{ name: "Look", kind: "pass_fail" }],
    };

    // Names are unique, ignoring case.
    const twice = await s.request(s.owner, "POST", plans, {
      ...base,
      parameters: [
        { name: "Program", value: "A" },
        { name: "program", value: "B" },
      ],
    });
    expect(twice.status).toBe(400);

    const plan = await s.ok(s.owner, "POST", plans, {
      ...base,
      description: "## Setup\n\n- Clean the part\n- Warm up the CMM",
      parameters: [
        { name: " CMM program ", value: "SHAFT_V2" },
        { name: "Temperature", value: "20 °C" },
      ],
    });
    expect(plan.parameters).toEqual([
      { name: "CMM program", value: "SHAFT_V2" },
      { name: "Temperature", value: "20 °C" },
    ]);
    // Members can't change plans (no inspection_plan:update).
    expect(
      (
        await s.request(
          s.member,
          "PATCH",
          `/quality/inspection-plan/${plan.id}`,
          {
            parameters: [],
          },
        )
      ).status,
    ).toBe(403);
    await s.ok(s.owner, "POST", `/quality/inspection-plan/${plan.id}/activate`);

    const lot = await s.ok(s.member, "POST", `${s.w}/inspection-lots`, {
      planId: plan.id,
      lotSize: "10",
    });
    expect(lot.planGuide).toEqual({
      text: "## Setup\n\n- Clean the part\n- Warm up the CMM",
      parameters: plan.parameters,
    });

    const next = await s.ok(
      s.owner,
      "POST",
      `/quality/inspection-plan/${plan.id}/revise`,
    );
    expect(next.revision).toBe(2);
    expect(next.parameters).toEqual(plan.parameters);
    const edited = await s.ok(
      s.owner,
      "PATCH",
      `/quality/inspection-plan/${next.id}`,
      { parameters: [{ name: "CMM program", value: "SHAFT_V3" }] },
    );
    expect(edited.parameters).toEqual([
      { name: "CMM program", value: "SHAFT_V3" },
    ]);
    // The lot of revision 1 keeps revision 1's guide.
    const again = await s.ok(
      s.member,
      "GET",
      `/quality/inspection-lot/${lot.id}`,
    );
    expect(again.planGuide.parameters).toEqual(plan.parameters);
  });
});
