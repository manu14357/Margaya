import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  gaugeStudyTable,
  recordEventTable,
  registerItemTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// Gauge R&R studies on a gauge: started with or without readings, results
// once every reading is in, a new size keeps what still fits, the average
// and range method only takes the sizes its constants cover, and only
// people who may edit gauges change studies.

beforeEach(async () => {
  await resetTestDatabase();
});

type User = Awaited<ReturnType<typeof createWorkspaceMember>>["user"];
// biome-ignore lint/suspicious/noExplicitAny: answers read as plain JSON
type Json = Record<string, any>;

// [operator][part][trial]: 2 operators, 5 parts, 2 trials.
const READINGS = [
  [
    [10.01, 10.02],
    [10.21, 10.2],
    [9.81, 9.83],
    [10.5, 10.48],
    [9.6, 9.62],
  ],
  [
    [10.03, 10.05],
    [10.24, 10.22],
    [9.84, 9.82],
    [10.53, 10.51],
    [9.63, 9.61],
  ],
];

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const member = await addWorkspaceMember(workspaceId, "member");
  const { user: stranger } = await createWorkspaceMember({ role: "owner" });
  await db.insert(workspaceAppTable).values({
    workspaceId,
    appKey: "quality",
    enabled: true,
    enabledBy: owner.id,
  });
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    const res = await app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text) as Json;
    } catch {
      json = { message: text };
    }
    return { status: res.status, json, text };
  };
  const [asset] = await db
    .insert(registerItemTable)
    .values({ workspaceId, kind: "asset", name: "Caliper", code: "CAL-1" })
    .returning();
  const gauge = `/quality/gauge/${asset?.id}`;
  const made = await request(owner, "PUT", gauge, {
    calibrationIntervalDays: 365,
  });
  expect(made.status, made.text).toBe(200);
  return {
    owner,
    viewer,
    member,
    stranger,
    workspaceId,
    assetId: asset?.id as string,
    gauge,
    request,
  };
}

describe("gauge R&R studies", () => {
  it("works out results once every reading is in", async () => {
    const s = await scene();
    const studies = `${s.gauge}/studies`;
    const setup = {
      name: "Yearly study",
      method: "anova",
      operators: ["Ana", "Ben"],
      partCount: 5,
      trialCount: 2,
      unit: "mm",
      tolerance: 2,
    };

    // Who may: viewers read, members (no gauge:update) can't start one.
    expect((await s.request(s.viewer, "POST", studies, setup)).status).toBe(
      403,
    );

    const started = await s.request(s.owner, "POST", studies, setup);
    expect(started.status, started.text).toBe(201);
    expect(started.json).toMatchObject({
      name: "Yearly study",
      filled: 0,
      total: 20,
      results: null,
      verdict: null,
      unit: "mm",
    });
    expect(started.json.readings).toHaveLength(2);
    expect(started.json.readings[0]).toHaveLength(5);
    expect(started.json.readings[0][0]).toEqual([null, null]);
    const one = `${studies}/${started.json.id}`;

    // Half the readings: still no results.
    const half = READINGS.map((operator, o) =>
      o === 0 ? operator : operator.map((part) => part.map(() => null)),
    );
    const partial = await s.request(s.owner, "PATCH", one, { readings: half });
    expect(partial.status, partial.text).toBe(200);
    expect(partial.json).toMatchObject({ filled: 10, results: null });

    // A grid of the wrong size is refused.
    const wrong = await s.request(s.owner, "PATCH", one, {
      readings: READINGS.slice(0, 1),
    });
    expect(wrong.status).toBe(400);
    expect(wrong.text).toContain("2 operators x 5 parts x 2 trials");

    const full = await s.request(s.owner, "PATCH", one, {
      readings: READINGS,
    });
    expect(full.status, full.text).toBe(200);
    const results = full.json.results;
    expect(results.method).toBe("anova");
    expect(results.basis).toBe("tolerance");
    expect(results.sd.grr).toBeGreaterThan(0);
    expect(results.ndc).toBeGreaterThanOrEqual(1);
    expect(results.anova.rows.at(-1)).toMatchObject({
      source: "total",
      df: 19,
    });
    expect(full.json.verdict).toBe(results.verdict);
    expect(full.json.grrPercent).toBeCloseTo(results.percentOfTolerance.grr, 6);

    // The same readings by average and range.
    const byRange = await s.request(s.owner, "PATCH", one, {
      method: "average_range",
    });
    expect(byRange.status, byRange.text).toBe(200);
    expect(byRange.json.results.method).toBe("average_range");
    expect(byRange.json.results.anova).toBeNull();

    // Four operators don't fit that method; ANOVA takes them.
    const four = await s.request(s.owner, "PATCH", one, {
      operators: ["Ana", "Ben", "Cy", "Di"],
    });
    expect(four.status).toBe(400);
    expect(four.text).toContain("average and range");
    const grown = await s.request(s.owner, "PATCH", one, {
      method: "anova",
      operators: ["Ana", "Ben", "Cy"],
      trialCount: 3,
    });
    expect(grown.status, grown.text).toBe(200);
    // The readings that still fit stay; the new cells are empty.
    expect(grown.json.readings[0][0]).toEqual([10.01, 10.02, null]);
    expect(grown.json.readings[2][4]).toEqual([null, null, null]);
    expect(grown.json).toMatchObject({ filled: 20, total: 45, results: null });

    // Names must differ.
    const twins = await s.request(s.owner, "PATCH", one, {
      operators: ["Ana", "ana"],
    });
    expect(twins.status).toBe(400);

    // Lists and reads: viewers yes, other workspaces no.
    const listed = await s.request(s.viewer, "GET", studies);
    expect(listed.status).toBe(200);
    expect(listed.json.studies).toHaveLength(1);
    expect(listed.json.studies[0]).toMatchObject({
      id: started.json.id,
      filled: 20,
      total: 45,
    });
    expect(listed.json.studies[0].readings).toBeUndefined();
    expect((await s.request(s.viewer, "GET", one)).status).toBe(200);
    expect((await s.request(s.stranger, "GET", studies)).status).toBe(404);
    expect((await s.request(s.stranger, "GET", one)).status).toBe(404);
    expect(
      (await s.request(s.member, "PATCH", one, { name: "Mine" })).status,
    ).toBe(403);

    // The gauge's history has it, and deleting it leaves a line too.
    expect((await s.request(s.viewer, "DELETE", one)).status).toBe(403);
    const gone = await s.request(s.owner, "DELETE", one);
    expect(gone.status, gone.text).toBe(200);
    expect((await s.request(s.owner, "GET", one)).status).toBe(404);
    const history = await db
      .select({ action: recordEventTable.action })
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.recordType, "gauge"),
          eq(recordEventTable.recordId, s.assetId),
        ),
      );
    const actions = history.map((row) => row.action);
    expect(actions).toContain("study_added");
    expect(actions).toContain("study_removed");
  });

  it("only lives on gauges, and a study on one gauge is not on another", async () => {
    const s = await scene();
    const created = await s.request(s.owner, "POST", `${s.gauge}/studies`, {
      name: "First",
      method: "average_range",
      operators: ["Ana", "Ben", "Cy"],
      partCount: 10,
      trialCount: 3,
    });
    expect(created.status, created.text).toBe(201);
    const [plain] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: s.workspaceId,
        kind: "asset",
        name: "Bench",
        code: "B-1",
      })
      .returning();
    const notGauge = `/quality/gauge/${plain?.id}/studies`;
    expect((await s.request(s.owner, "GET", notGauge)).status).toBe(404);
    expect(
      (
        await s.request(s.owner, "POST", notGauge, {
          name: "X",
          method: "anova",
          operators: ["A", "B"],
          partCount: 2,
          trialCount: 2,
        })
      ).status,
    ).toBe(404);
    await s.request(s.owner, "PUT", `/quality/gauge/${plain?.id}`, {
      calibrationIntervalDays: 90,
    });
    expect(
      (
        await s.request(
          s.owner,
          "GET",
          `/quality/gauge/${plain?.id}/studies/${created.json.id}`,
        )
      ).status,
    ).toBe(404);
    // Too big for the hand method from the start.
    const big = await s.request(s.owner, "POST", `${s.gauge}/studies`, {
      name: "Big",
      method: "average_range",
      operators: ["Ana", "Ben"],
      partCount: 12,
      trialCount: 2,
    });
    expect(big.status).toBe(400);
    const rows = await db
      .select({ id: gaugeStudyTable.id })
      .from(gaugeStudyTable)
      .where(eq(gaugeStudyTable.workspaceId, s.workspaceId));
    expect(rows).toHaveLength(1);
  });
});
