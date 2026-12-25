import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db, { schema } from "../../apps/api/src/database";
import {
  auditLogTable,
  costEntryTable,
  costRateTable,
  expenseTable,
  recordEventTable,
  timeEntryCostTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { WEBHOOK_SOURCE_EVENTS } from "../../apps/api/src/webhook/catalog";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";

// The Costing app end to end: the app gate, the cost permissions,
// pricing time at the rate of its own day (00 rule 13), the append-only
// ledger, the lock date, expenses, the export, project on hold, and that no
// amount ever leaves through events, webhooks or time-entry responses.

type User = typeof schema.userTable.$inferSelect;

// Every event the costing code and time tracking publish, as published.
const published: { type: string; data: unknown }[] = [];
const WATCHED = [
  "costing.cost_entry_created",
  "costing.cost_entry_reversed",
  "costing.budget_updated",
  "costing.rate_changed",
  "costing.settings_updated",
  "costing.exported",
  "costing.expense_submitted",
  "costing.expense_approved",
  "costing.expense_rejected",
  "costing.expense_withdrawn",
  "costing.expense_voided",
  "time-entry.created",
  "project.held",
  "project.resumed",
];

beforeAll(async () => {
  for (const type of WATCHED) {
    await subscribeToEvent(type, async (data) => {
      published.push({ type, data });
    });
  }
});

const MONEY_KEYS = /amount|rate(Minor)?"|minor|cost"|budget"|seconds|bill/i;

async function scene({ costingOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const { project, columns } = await createProjectFixture({
    workspaceId: workspace.id,
  });
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: project.id,
      title: "Fit the press",
      status: "to-do",
      columnId: columns.todo.id,
      priority: "low",
      number: 1,
      position: 1,
    })
    .returning();
  if (costingOn) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "costing",
      enabled: true,
      enabledBy: owner.id,
    });
  }

  const { app } = createApp();
  const call = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const w = `/costing/workspace/${workspace.id}`;
  const addRate = (as: User, body: Record<string, unknown>) =>
    call(as, "POST", `${w}/rates`, body);
  const logTime = (as: User, start: string, end?: string, extra = {}) =>
    call(as, "POST", "/time-entry", {
      taskId: task.id,
      startTime: start,
      ...(end ? { endTime: end } : {}),
      ...extra,
    });
  const ledger = () =>
    db
      .select()
      .from(costEntryTable)
      .where(eq(costEntryTable.projectId, project.id))
      .orderBy(costEntryTable.createdAt);

  return {
    app,
    owner,
    admin,
    member,
    viewer,
    workspace,
    project,
    task,
    call,
    w,
    addRate,
    logTime,
    ledger,
  };
}

beforeEach(async () => {
  await resetTestDatabase();
  published.length = 0;
});

describe("app gate and permissions", () => {
  it("answers 403 APP_DISABLED while Costing is off, and prices nothing", async () => {
    const s = await scene({ costingOn: false });
    const res = await s.call(
      s.owner,
      "GET",
      `/costing/project/${s.project.id}/summary`,
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("APP_DISABLED");

    const logged = await s.logTime(
      s.owner,
      "2026-03-02T09:00:00Z",
      "2026-03-02T10:00:00Z",
    );
    expect(logged.status).toBe(200);
    expect(await s.ledger()).toHaveLength(0);
    expect(await db.select().from(timeEntryCostTable)).toHaveLength(0);
  });

  it("keeps money, rates and exports from members and viewers", async () => {
    const s = await scene();
    for (const who of [s.member, s.viewer]) {
      expect(
        (await s.call(who, "GET", `/costing/project/${s.project.id}/summary`))
          .status,
      ).toBe(403);
      expect(
        (await s.call(who, "GET", `/costing/task/${s.task.id}/summary`)).status,
      ).toBe(403);
      expect((await s.call(who, "GET", `${s.w}/projects`)).status).toBe(403);
      expect((await s.call(who, "GET", `${s.w}/rates`)).status).toBe(403);
      expect(
        (
          await s.addRate(who, {
            kind: "labour",
            subjectType: "default",
            rateMinor: 1,
            validFrom: "2026-01-01",
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await s.call(who, "POST", `${s.w}/exports`, {
            from: "2026-01-01",
            to: "2026-01-31",
            format: "detail",
          })
        ).status,
      ).toBe(403);
      expect((await s.call(who, "GET", `${s.w}/expenses`)).status).toBe(403);
      expect(
        (
          await s.call(
            who,
            "POST",
            `/costing/project/${s.project.id}/expenses`,
            { description: "x", amountMinor: 100, entryDate: "2026-03-01" },
          )
        ).status,
      ).toBe(403);
      expect(
        (await s.call(who, "POST", `/project/${s.project.id}/hold`, {})).status,
      ).toBe(403);
    }
    // Settings hold no money: every member reads them.
    expect((await s.call(s.member, "GET", `${s.w}/settings`)).status).toBe(200);
    expect(
      (
        await s.call(s.member, "PUT", `${s.w}/settings`, {
          defaultBillable: true,
        })
      ).status,
    ).toBe(403);

    for (const who of [s.owner, s.admin]) {
      expect(
        (await s.call(who, "GET", `/costing/project/${s.project.id}/summary`))
          .status,
      ).toBe(200);
      expect((await s.call(who, "GET", `${s.w}/rates`)).status).toBe(200);
    }
  });

  it("answers 404 for another workspace's project", async () => {
    const s = await scene();
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    const res = await s.call(
      stranger,
      "GET",
      `/costing/project/${s.project.id}/summary`,
    );
    expect(res.status).toBe(404);
  });
});

describe("time priced at the rate of its own day (00 rule 13)", () => {
  it("prices with the member rate, then keeps that day's rate on edits", async () => {
    const s = await scene();
    expect(
      (
        await s.addRate(s.owner, {
          kind: "labour",
          subjectType: "default",
          rateMinor: 3000,
          validFrom: "2026-01-01",
        })
      ).status,
    ).toBe(200);
    const memberRate = await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "member",
      subjectId: s.owner.id,
      rateMinor: 4000,
      validFrom: "2026-01-01",
      validTo: "2026-06-30",
    });
    expect(memberRate.status).toBe(200);
    // A later, higher rate: "today's" rate for the edit below.
    expect(
      (
        await s.addRate(s.owner, {
          kind: "labour",
          subjectType: "member",
          subjectId: s.owner.id,
          rateMinor: 9000,
          validFrom: "2026-07-01",
        })
      ).status,
    ).toBe(200);

    const created = await s.logTime(
      s.owner,
      "2026-03-02T09:00:00Z",
      "2026-03-02T10:30:00Z",
    );
    expect(created.status).toBe(200);
    const entry = await created.json();
    let rows = await s.ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "labour",
      amountMinor: 6000,
      rateMinor: 4000,
      entryDate: "2026-03-02",
      seconds: 5400,
    });

    // An edit that changes nothing costed posts nothing.
    await s.call(s.owner, "PUT", `/time-entry/${entry.id}`, {
      startTime: "2026-03-02T09:00:00Z",
      endTime: "2026-03-02T10:30:00Z",
      description: "renamed",
    });
    expect(await s.ledger()).toHaveLength(1);

    // A longer range: reversal plus a new row, still at March's rate.
    const edited = await s.call(s.owner, "PUT", `/time-entry/${entry.id}`, {
      startTime: "2026-03-02T09:00:00Z",
      endTime: "2026-03-02T11:00:00Z",
    });
    expect(edited.status).toBe(200);
    rows = await s.ledger();
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({
      reversesId: rows[0]?.id,
      amountMinor: -6000,
      entryDate: "2026-03-02",
    });
    expect(rows[2]).toMatchObject({ amountMinor: 8000, rateMinor: 4000 });

    // Deleting the entry reverses its live row; the ledger nets to zero.
    expect(
      (await s.call(s.owner, "DELETE", `/time-entry/${entry.id}`)).status,
    ).toBe(200);
    rows = await s.ledger();
    expect(rows).toHaveLength(4);
    expect(rows.reduce((sum, row) => sum + row.amountMinor, 0)).toBe(0);
  });

  it("falls back to the role rate, then the default, and counts unpriced time", async () => {
    const s = await scene();
    const unpriced = await s.logTime(
      s.member,
      "2026-03-03T09:00:00Z",
      "2026-03-03T10:00:00Z",
    );
    expect(unpriced.status).toBe(200);
    expect(await s.ledger()).toHaveLength(0);
    const summary = await (
      await s.call(s.owner, "GET", `/costing/project/${s.project.id}/summary`)
    ).json();
    expect(summary.unpricedSeconds).toBe(3600);

    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "role",
      subjectId: "member",
      rateMinor: 2500,
      validFrom: "2026-01-01",
    });
    await s.logTime(s.member, "2026-03-04T09:00:00Z", "2026-03-04T11:00:00Z");
    const rows = await s.ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amountMinor: 5000,
      rateMinor: 2500,
      userId: s.member.id,
    });
  });

  it("costs earlier time once a rate covers it, each day at its own rate, and only once", async () => {
    const s = await scene();
    for (const day of ["2026-03-02", "2026-03-03", "2026-03-04"])
      await s.logTime(s.member, `${day}T09:00:00Z`, `${day}T10:00:00Z`);
    expect(await s.ledger()).toHaveLength(0);
    // Nothing covers the first day; the second and third have their own rate.
    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "default",
      rateMinor: 2000,
      validFrom: "2026-03-03",
      validTo: "2026-03-03",
    });
    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "default",
      rateMinor: 3000,
      validFrom: "2026-03-04",
    });
    const path = `/costing/project/${s.project.id}/price-time`;
    expect((await s.call(s.member, "POST", path)).status).toBe(403);
    const first = await s.call(s.owner, "POST", path);
    expect(first.status, await first.clone().text()).toBe(200);
    expect(await first.json()).toMatchObject({
      totalMinor: 5000,
      unpricedSeconds: 3600,
    });
    await s.call(s.owner, "POST", path);
    const rows = await s.ledger();
    expect(rows.map((row) => [row.entryDate, row.amountMinor]).sort()).toEqual([
      ["2026-03-03", 2000],
      ["2026-03-04", 3000],
    ]);
  });

  it("snapshots the bill rate for billable time", async () => {
    const s = await scene();
    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "default",
      rateMinor: 3000,
      validFrom: "2026-01-01",
    });
    await s.addRate(s.owner, {
      kind: "bill",
      subjectType: "default",
      rateMinor: 10000,
      validFrom: "2026-01-01",
    });
    const res = await s.logTime(
      s.owner,
      "2026-03-05T09:00:00Z",
      "2026-03-05T10:00:00Z",
      { billable: true },
    );
    const entry = await res.json();
    expect(entry.billable).toBe(true);
    const [row] = await s.ledger();
    expect(row).toMatchObject({
      billable: true,
      billAmountMinor: 10000,
      amountMinor: 3000,
    });

    // Turning billable off re-posts without a bill amount.
    await s.call(s.owner, "PUT", `/time-entry/${entry.id}`, {
      startTime: "2026-03-05T09:00:00Z",
      endTime: "2026-03-05T10:00:00Z",
      billable: false,
    });
    const rows = await s.ledger();
    expect(rows.at(-1)).toMatchObject({
      billable: false,
      billAmountMinor: null,
    });
  });

  it('keeps billable time without a cost rate as "No rate", then prices it once a rate covers the day', async () => {
    const s = await scene();
    await s.addRate(s.owner, {
      kind: "bill",
      subjectType: "default",
      rateMinor: 10000,
      validFrom: "2026-01-01",
    });
    // Allowed: logging billable time is never refused for a missing rate.
    const billable = await s.logTime(
      s.member,
      "2026-03-05T09:00:00Z",
      "2026-03-05T10:00:00Z",
      { billable: true },
    );
    expect(billable.status).toBe(200);
    // Plain time with no rate at all still posts nothing.
    await s.logTime(s.member, "2026-03-06T09:00:00Z", "2026-03-06T10:00:00Z", {
      billable: false,
    });
    const [row, ...rest] = await s.ledger();
    expect(rest).toHaveLength(0);
    expect(row).toMatchObject({
      billable: true,
      billAmountMinor: 10000,
      amountMinor: 0,
      rateId: null,
      rateMinor: null,
    });
    const summaryPath = `/costing/project/${s.project.id}/summary`;
    const summary = await (await s.call(s.owner, "GET", summaryPath)).json();
    expect(summary).toMatchObject({
      totalMinor: 0,
      billableMinor: 10000,
      unpricedSeconds: 7200,
    });
    const page = await (
      await s.call(s.owner, "GET", `/costing/project/${s.project.id}/entries`)
    ).json();
    expect(page.entries).toMatchObject([{ noRate: true, amountMinor: 0 }]);
    // Members never see costs, rate or not.
    expect(
      (
        await s.call(
          s.member,
          "GET",
          `/costing/project/${s.project.id}/entries`,
        )
      ).status,
    ).toBe(403);

    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "default",
      rateMinor: 3000,
      validFrom: "2026-01-01",
    });
    const priced = await s.call(
      s.owner,
      "POST",
      `/costing/project/${s.project.id}/price-time`,
    );
    expect(priced.status).toBe(200);
    expect(await priced.json()).toMatchObject({
      totalMinor: 6000,
      billableMinor: 10000,
      unpricedSeconds: 0,
    });
    const after = await (
      await s.call(s.owner, "GET", `/costing/project/${s.project.id}/entries`)
    ).json();
    // The no-rate row is reversed (it had no cost), the priced one replaces it.
    expect(
      after.entries.filter(
        (entry: { reversedBy: string | null; reversesId: string | null }) =>
          !entry.reversedBy && !entry.reversesId,
      ),
    ).toHaveLength(2);
    expect(
      after.entries.some(
        (entry: {
          noRate: boolean;
          reversesId: string | null;
          reversedBy: string | null;
        }) => entry.noRate && !entry.reversesId && !entry.reversedBy,
      ),
    ).toBe(false);
  });

  it("uses the workspace billable default when the logger doesn't say", async () => {
    const s = await scene();
    expect(
      (
        await s.call(s.owner, "PUT", `${s.w}/settings`, {
          defaultBillable: true,
        })
      ).status,
    ).toBe(200);
    const entry = await (
      await s.logTime(s.member, "2026-03-05T09:00:00Z", "2026-03-05T10:00:00Z")
    ).json();
    expect(entry.billable).toBe(true);
  });
});

describe("rates are never re-priced once used", () => {
  it("refuses changing a used rate's amount, deleting it, overlaps and ending it before its last use", async () => {
    const s = await scene();
    const rate = await (
      await s.addRate(s.owner, {
        kind: "labour",
        subjectType: "default",
        rateMinor: 3000,
        validFrom: "2026-01-01",
      })
    ).json();
    await s.logTime(s.owner, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z");

    expect(
      (
        await s.call(s.owner, "PATCH", `${s.w}/rates/${rate.id}`, {
          rateMinor: 3500,
        })
      ).status,
    ).toBe(409);
    expect(
      (await s.call(s.owner, "DELETE", `${s.w}/rates/${rate.id}`)).status,
    ).toBe(409);
    expect(
      (
        await s.call(s.owner, "PATCH", `${s.w}/rates/${rate.id}`, {
          validTo: "2026-03-09",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await s.addRate(s.owner, {
          kind: "labour",
          subjectType: "default",
          rateMinor: 1,
          validFrom: "2026-06-01",
        })
      ).status,
    ).toBe(409);

    const ended = await s.call(s.owner, "PATCH", `${s.w}/rates/${rate.id}`, {
      validTo: "2026-05-31",
    });
    expect(ended.status).toBe(200);
    expect((await ended.json()).used).toBe(true);
    expect(
      (
        await s.addRate(s.owner, {
          kind: "labour",
          subjectType: "default",
          rateMinor: 4000,
          validFrom: "2026-06-01",
        })
      ).status,
    ).toBe(200);

    const unused = await (
      await s.addRate(s.owner, {
        kind: "bill",
        subjectType: "default",
        rateMinor: 100,
        validFrom: "2026-01-01",
      })
    ).json();
    expect(
      (await s.call(s.owner, "DELETE", `${s.w}/rates/${unused.id}`)).status,
    ).toBe(200);
    expect(
      await db
        .select()
        .from(costRateTable)
        .where(eq(costRateTable.id, unused.id)),
    ).toHaveLength(0);
  });

  it("refuses a subject outside the workspace", async () => {
    const s = await scene();
    const { user: stranger } = await createWorkspaceMember();
    const res = await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "member",
      subjectId: stranger.id,
      rateMinor: 1,
      validFrom: "2026-01-01",
    });
    expect(res.status).toBe(400);
  });
});

describe("lock date", () => {
  it("refuses new, edited and deleted time on locked days but never a stop", async () => {
    const s = await scene();
    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "default",
      rateMinor: 3000,
      validFrom: "2026-01-01",
    });
    const entry = await (
      await s.logTime(s.owner, "2026-03-10T09:00:00Z", "2026-03-10T10:00:00Z")
    ).json();
    expect(
      (
        await s.call(s.owner, "PUT", `${s.w}/settings`, {
          lockDate: "2026-03-31",
        })
      ).status,
    ).toBe(200);

    expect(
      (await s.logTime(s.owner, "2026-03-11T09:00:00Z", "2026-03-11T10:00:00Z"))
        .status,
    ).toBe(422);
    expect(
      (
        await s.call(s.owner, "PUT", `/time-entry/${entry.id}`, {
          startTime: "2026-03-10T09:00:00Z",
          endTime: "2026-03-10T12:00:00Z",
        })
      ).status,
    ).toBe(422);
    // Moving an open entry into the locked range is refused as well.
    const april = await (
      await s.logTime(s.owner, "2026-04-02T09:00:00Z", "2026-04-02T10:00:00Z")
    ).json();
    expect(
      (
        await s.call(s.owner, "PUT", `/time-entry/${april.id}`, {
          startTime: "2026-03-30T09:00:00Z",
          endTime: "2026-03-30T10:00:00Z",
        })
      ).status,
    ).toBe(422);
    expect(
      (await s.call(s.owner, "DELETE", `/time-entry/${entry.id}`)).status,
    ).toBe(422);
    // The refused edit left the entry and the ledger as they were.
    expect(await s.ledger()).toHaveLength(2);

    // A timer that started before the lock can still be stopped.
    const [running] = await db
      .insert(schema.timeEntryTable)
      .values({
        taskId: s.task.id,
        userId: s.owner.id,
        startTime: new Date("2026-03-20T09:00:00Z"),
      })
      .returning();
    const stopped = await s.call(
      s.owner,
      "POST",
      `/time-entry/${running?.id}/stop`,
    );
    expect(stopped.status).toBe(200);
  });

  it("asks to acknowledge warnings before locking past a running timer", async () => {
    const s = await scene();
    await db.insert(schema.timeEntryTable).values({
      taskId: s.task.id,
      userId: s.member.id,
      startTime: new Date("2026-03-20T09:00:00Z"),
    });
    const refused = await s.call(s.owner, "PUT", `${s.w}/settings`, {
      lockDate: "2026-03-31",
    });
    expect(refused.status).toBe(409);
    const body = await refused.json();
    expect(body.code).toBe("PREFLIGHT_WARNINGS");
    expect(body.problems.map((w: { code: string }) => w.code)).toEqual([
      "running_timers",
    ]);
    const ok = await s.call(s.owner, "PUT", `${s.w}/settings`, {
      lockDate: "2026-03-31",
      acknowledgedWarnings: ["running_timers"],
    });
    expect(ok.status).toBe(200);
    expect((await ok.json()).lockDate).toBe("2026-03-31");
    // A future lock date would refuse today's time.
    expect(
      (
        await s.call(s.owner, "PUT", `${s.w}/settings`, {
          lockDate: "2999-01-01",
        })
      ).status,
    ).toBe(400);
  });

  it("previews what a lock date would freeze, without moving it", async () => {
    const s = await scene();
    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "default",
      rateMinor: 3000,
      validFrom: "2026-01-01",
    });
    // One cost inside the lock and one after it.
    await s.logTime(s.owner, "2026-03-02T09:00:00Z", "2026-03-02T10:00:00Z");
    await s.logTime(s.owner, "2026-04-02T09:00:00Z", "2026-04-02T10:00:00Z");
    expect(await s.ledger()).toHaveLength(2);
    await db.insert(schema.timeEntryTable).values({
      taskId: s.task.id,
      userId: s.member.id,
      startTime: new Date("2026-03-20T09:00:00Z"),
    });
    for (const entryDate of ["2026-03-12", "2026-04-12"]) {
      const made = await s.call(
        s.admin,
        "POST",
        `/costing/project/${s.project.id}/expenses`,
        { description: "Gloves", amountMinor: 4321, entryDate },
      );
      expect(made.status).toBe(200);
    }

    const preview = (as: User, date: string) =>
      s.call(as, "GET", `${s.w}/lock-preview?date=${date}`);
    const res = await preview(s.owner, "2026-03-31");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      date: "2026-03-31",
      currentLockDate: null,
      costEntries: 1,
      warnings: [
        { code: "running_timers", severity: "warn", values: { count: 1 } },
        { code: "pending_expenses", severity: "warn", values: { count: 1 } },
      ],
    });
    // Counts only.
    expect(JSON.stringify(body)).not.toMatch(/amount|4321|3000/);
    const settings = await s.call(s.owner, "GET", `${s.w}/settings`);
    expect((await settings.json()).lockDate).toBeNull();

    expect((await preview(s.member, "2026-03-31")).status).toBe(403);
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect((await preview(stranger, "2026-03-31")).status).toBe(403);
    expect((await preview(s.owner, "2026-02-30")).status).toBe(400);
  });
});

describe("expenses", () => {
  it("lets the only person who may decide do it signed in, on record", async () => {
    const s = await scene();
    const claim = async () => {
      const made = await s.call(
        s.owner,
        "POST",
        `/costing/project/${s.project.id}/expenses`,
        {
          description: "Bearings",
          amountMinor: 1000,
          entryDate: "2026-03-12",
        },
      );
      expect(made.status).toBe(200);
      return ((await made.json()) as { id: string }).id;
    };
    const id = await claim();
    const step = (action: string) =>
      s.call(s.owner, "POST", `/costing/expense/${id}/${action}`, {});
    // The admin may approve too.
    expect((await step("approve")).status).toBe(403);
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "member" })
      .where(eq(schema.workspaceUserTable.userId, s.admin.id));

    const key = await createApiKey(s.owner);
    const byKey = async (action: string) => {
      mockAnonymousSession();
      return s.app.request(`/api/costing/expense/${id}/${action}`, {
        method: "POST",
        headers: { ...key.headers, "content-type": "application/json" },
        body: "{}",
      });
    };
    const refused = await byKey("approve");
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("signed in as yourself");
    expect((await step("approve")).status).toBe(200);
    expect((await byKey("void")).status).toBe(403);
    expect((await step("void")).status).toBe(200);

    const history = await db
      .select({ action: recordEventTable.action })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, id));
    expect(history.map((row) => row.action).sort()).toEqual([
      "self_approved",
      "self_voided",
    ]);
    await settleAuditWrites();
    const audit = await db
      .select({ action: auditLogTable.action })
      .from(auditLogTable)
      .where(eq(auditLogTable.targetId, id));
    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        "approval_policy.self_approved",
        "approval_policy.self_voided",
      ]),
    );
  });

  it("posts on approval once, reverses on void, and keeps every state", async () => {
    const s = await scene();
    const created = await s.call(
      s.admin,
      "POST",
      `/costing/project/${s.project.id}/expenses`,
      {
        taskId: s.task.id,
        description: "Bearings",
        amountMinor: 12345,
        entryDate: "2026-03-12",
        kind: "material",
      },
    );
    expect(created.status).toBe(200);
    const expense = await created.json();
    expect(expense.status).toBe("submitted");
    expect(await s.ledger()).toHaveLength(0);

    // Someone else can't withdraw it.
    expect(
      (await s.call(s.owner, "POST", `/costing/expense/${expense.id}/withdraw`))
        .status,
    ).toBe(403);
    // The claimant can't approve their own expense, even as an admin.
    expect(
      (
        await s.call(
          s.admin,
          "POST",
          `/costing/expense/${expense.id}/approve`,
          {},
        )
      ).status,
    ).toBe(403);
    expect(await s.ledger()).toHaveLength(0);

    expect(
      (
        await s.call(
          s.owner,
          "POST",
          `/costing/expense/${expense.id}/approve`,
          {},
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await s.call(
          s.owner,
          "POST",
          `/costing/expense/${expense.id}/approve`,
          {},
        )
      ).status,
    ).toBe(409);
    let rows = await s.ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "material",
      amountMinor: 12345,
      sourceType: "expense",
      sourceId: expense.id,
    });

    // The claimant can't void their own approved claim either.
    const selfVoid = await s.call(
      s.admin,
      "POST",
      `/costing/expense/${expense.id}/void`,
      {},
    );
    expect(selfVoid.status).toBe(403);
    expect(await selfVoid.text()).toContain("can't void your own expense");
    expect(await s.ledger()).toHaveLength(1);

    expect(
      (await s.call(s.owner, "POST", `/costing/expense/${expense.id}/void`, {}))
        .status,
    ).toBe(200);
    rows = await s.ledger();
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      reversesId: rows[0]?.id,
      amountMinor: -12345,
    });
    const [stored] = await db
      .select()
      .from(expenseTable)
      .where(eq(expenseTable.id, expense.id));
    expect(stored?.status).toBe("voided");
  });

  it("lets a claimant without expense:read see only their own claims", async () => {
    const s = await scene();
    // An admin grants members the right to submit expenses.
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId: s.workspace.id,
      role: "member",
      permission: JSON.stringify({
        project: ["create", "read"],
        task: ["create", "read", "update"],
        workspace: ["read"],
        expense: ["create"],
      }),
    });
    await s.call(s.admin, "POST", `/costing/project/${s.project.id}/expenses`, {
      description: "Admin's",
      amountMinor: 500,
      entryDate: "2026-03-12",
    });
    const own = await s.call(
      s.member,
      "POST",
      `/costing/project/${s.project.id}/expenses`,
      { description: "Mine", amountMinor: 700, entryDate: "2026-03-12" },
    );
    expect(own.status).toBe(200);
    const list = await (
      await s.call(s.member, "GET", `${s.w}/expenses`)
    ).json();
    expect(
      list.expenses.map((e: { description: string }) => e.description),
    ).toEqual(["Mine"]);
    // Still no approving, no project money.
    expect(
      (
        await s.call(
          s.member,
          "POST",
          `/costing/expense/${(await own.json()).id}/approve`,
          {},
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await s.call(
          s.member,
          "GET",
          `/costing/project/${s.project.id}/summary`,
        )
      ).status,
    ).toBe(403);
  });

  it("refuses an expense dated on a locked day", async () => {
    const s = await scene();
    await s.call(s.owner, "PUT", `${s.w}/settings`, { lockDate: "2026-03-31" });
    const res = await s.call(
      s.owner,
      "POST",
      `/costing/project/${s.project.id}/expenses`,
      { description: "Late", amountMinor: 100, entryDate: "2026-03-15" },
    );
    expect(res.status).toBe(422);
  });

  it("rejects a waiting expense once, with its note, and posts nothing", async () => {
    const s = await scene();
    const created = await s.call(
      s.admin,
      "POST",
      `/costing/project/${s.project.id}/expenses`,
      { description: "Lunch", amountMinor: 4321, entryDate: "2026-03-12" },
    );
    expect(created.status).toBe(200);
    const { id } = await created.json();
    const reject = (as: User, body: Record<string, unknown> = {}) =>
      s.call(as, "POST", `/costing/expense/${id}/reject`, body);

    expect((await reject(s.member)).status).toBe(403);
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect((await reject(stranger)).status).toBe(404);

    const res = await reject(s.owner, { note: " No receipt " });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id,
      status: "rejected",
      decidedBy: s.owner.id,
      decisionNote: "No receipt",
    });
    expect((await reject(s.owner)).status).toBe(409);
    expect(
      (await s.call(s.owner, "POST", `/costing/expense/${id}/approve`, {}))
        .status,
    ).toBe(409);
    const [stored] = await db
      .select()
      .from(expenseTable)
      .where(eq(expenseTable.id, id));
    expect(stored).toMatchObject({
      status: "rejected",
      decisionNote: "No receipt",
      costEntryId: null,
    });
    expect(await s.ledger()).toHaveLength(0);

    const told = published.filter(
      ({ type }) => type === "costing.expense_rejected",
    );
    expect(told).toHaveLength(1);
    expect(JSON.stringify(told[0]?.data)).not.toMatch(MONEY_KEYS);
    expect(JSON.stringify(told[0]?.data)).not.toMatch(/4321|Lunch|receipt/);
  });
});

describe("budget against actual and the export", () => {
  it("compares budgets with the ledger and exports totals that tie out", async () => {
    const s = await scene();
    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "default",
      rateMinor: 3000,
      validFrom: "2026-01-01",
    });
    await s.logTime(s.owner, "2026-03-02T09:00:00Z", "2026-03-02T11:00:00Z");
    const budget = await s.call(
      s.owner,
      "PUT",
      `/costing/project/${s.project.id}/budget`,
      {
        budgets: [{ kind: "total", amountMinor: 100000, minutes: 600 }],
      },
    );
    expect(budget.status).toBe(200);
    const summary = await budget.json();
    expect(summary.totalMinor).toBe(6000);
    expect(summary.budgets).toMatchObject([
      { kind: "total", amountMinor: 100000, minutes: 600 },
    ]);
    expect(summary.byMonth).toEqual([
      { month: "2026-03", amountMinor: 6000, seconds: 7200 },
    ]);

    const exported = await s.call(s.owner, "POST", `${s.w}/exports`, {
      from: "2026-03-01",
      to: "2026-03-31",
      format: "summary",
      advanceLock: true,
    });
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-type")).toContain("text/csv");
    expect(await exported.text()).toContain(
      '"2026-03-02","labour","1","2","60","6000","USD"',
    );
    const settings = await (
      await s.call(s.owner, "GET", `${s.w}/settings`)
    ).json();
    expect(settings).toMatchObject({
      lockDate: "2026-03-31",
      currencyLocked: true,
    });
    // The currency can't change once costs exist.
    expect(
      (await s.call(s.owner, "PUT", `${s.w}/settings`, { currency: "EUR" }))
        .status,
    ).toBe(409);
  });
});

describe("cost readers without cost_rate:read", () => {
  it("withhold per-person and per-row time, and blank tasks moved out of sight", async () => {
    const s = await scene();
    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "default",
      rateMinor: 3000,
      validFrom: "2026-01-01",
    });
    await s.logTime(s.owner, "2026-03-02T09:00:00Z", "2026-03-02T11:00:00Z");
    // A controller reads costs but not rates.
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId: s.workspace.id,
      role: "controller",
      permission: JSON.stringify({
        cost: ["read"],
        project: ["read"],
        task: ["read"],
        workspace: ["read"],
      }),
    });
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "controller" })
      .where(eq(schema.workspaceUserTable.userId, s.member.id));

    type Summary = {
      seconds: number;
      byKind: { seconds: number }[];
      byPerson: { seconds: number | null; amountMinor: number }[];
      byTask: {
        title: string | null;
        number: number | null;
        key: string | null;
        seconds: number | null;
      }[];
    };
    const summaryOf = async (who: User) => {
      const res = await s.call(
        who,
        "GET",
        `/costing/project/${s.project.id}/summary`,
      );
      expect(res.status).toBe(200);
      return (await res.json()) as Summary;
    };
    const entriesOf = async (who: User) => {
      const res = await s.call(
        who,
        "GET",
        `/costing/project/${s.project.id}/entries`,
      );
      expect(res.status).toBe(200);
      return (
        (await res.json()) as {
          entries: {
            seconds: number | null;
            taskTitle: string | null;
            taskKey: string | null;
          }[];
        }
      ).entries;
    };
    const detailOf = async (who: User) => {
      const res = await s.call(who, "POST", `${s.w}/exports`, {
        from: "2026-03-01",
        to: "2026-03-31",
        format: "detail",
      });
      expect(res.status).toBe(200);
      return res.text();
    };

    const owner = await summaryOf(s.owner);
    expect(owner.byPerson[0]?.seconds).toBe(7200);
    expect(owner.byTask[0]?.seconds).toBe(7200);
    // The key people know the task by: its project's slug and number.
    expect(owner.byTask[0]?.key).toBe(
      `${s.project.slug.toUpperCase()}-${s.task.number}`,
    );
    expect((await entriesOf(s.owner))[0]?.seconds).toBe(7200);
    expect((await entriesOf(s.owner))[0]?.taskKey).toBe(owner.byTask[0]?.key);
    expect(await detailOf(s.owner)).toContain('"2","30","60","6000"');

    const controller = await summaryOf(s.member);
    // Totals stay; per-person and per-task time beside the amount don't.
    expect(controller.seconds).toBe(7200);
    expect(controller.byKind[0]?.seconds).toBe(7200);
    expect(controller.byPerson[0]).toMatchObject({
      seconds: null,
      amountMinor: 6000,
    });
    expect(controller.byTask[0]?.seconds).toBeNull();
    expect((await entriesOf(s.member))[0]?.seconds).toBeNull();
    const detail = await detailOf(s.member);
    expect(detail).toContain('"","","60","6000"');
    expect(detail).not.toContain('"2","30"');

    // The task moves to a restricted project the controller can't see: its
    // cost rows stay in the ledger, without its title or number.
    const { project: secret } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, secret.id));
    await db
      .update(schema.taskTable)
      .set({ projectId: secret.id })
      .where(eq(schema.taskTable.id, s.task.id));
    const moved = await summaryOf(s.member);
    expect(moved.byTask[0]).toMatchObject({
      title: null,
      number: null,
      key: null,
    });
    expect((await entriesOf(s.member))[0]).toMatchObject({
      taskTitle: null,
      taskKey: null,
    });
    expect(await detailOf(s.member)).not.toContain("Fit the press");
    expect((await summaryOf(s.owner)).byTask[0]).toMatchObject({
      title: "Fit the press",
      key: `${secret.slug.toUpperCase()}-${s.task.number}`,
    });
  });
});

describe("project on hold", () => {
  it("refuses new time while held, keeps stops and past time, and resumes", async () => {
    const s = await scene({ costingOn: false });
    const [running] = await db
      .insert(schema.timeEntryTable)
      .values({
        taskId: s.task.id,
        userId: s.member.id,
        startTime: new Date(Date.now() - 60_000),
      })
      .returning();

    const held = await s.call(
      s.admin,
      "POST",
      `/project/${s.project.id}/hold`,
      { reason: "Waiting for parts" },
    );
    expect(held.status).toBe(200);
    expect(await held.json()).toMatchObject({
      holdReason: "Waiting for parts",
      heldBy: s.admin.id,
    });

    const timer = await s.logTime(s.member, new Date().toISOString());
    expect(timer.status).toBe(409);
    expect(await timer.text()).toContain("on hold");
    // Work done before the hold can still be logged.
    expect(
      (
        await s.logTime(
          s.member,
          "2026-03-02T09:00:00Z",
          "2026-03-02T10:00:00Z",
        )
      ).status,
    ).toBe(200);
    // Stopping a running timer is never refused.
    expect(
      (await s.call(s.member, "POST", `/time-entry/${running?.id}/stop`))
        .status,
    ).toBe(200);

    expect(
      (await s.call(s.member, "POST", `/project/${s.project.id}/resume`))
        .status,
    ).toBe(403);
    expect(
      (await s.call(s.admin, "POST", `/project/${s.project.id}/resume`)).status,
    ).toBe(200);
    expect((await s.logTime(s.member, new Date().toISOString())).status).toBe(
      200,
    );

    const kinds = published.map((event) => event.type);
    expect(kinds).toContain("project.held");
    expect(kinds).toContain("project.resumed");
  });
});

describe("no cost amount leaves the cost routes", () => {
  it("keeps amounts, rates and hours out of events and time-entry responses", async () => {
    const s = await scene();
    await s.addRate(s.owner, {
      kind: "labour",
      subjectType: "default",
      rateMinor: 3000,
      validFrom: "2026-01-01",
    });
    await s.addRate(s.owner, {
      kind: "bill",
      subjectType: "default",
      rateMinor: 9000,
      validFrom: "2026-01-01",
    });
    const created = await s.logTime(
      s.member,
      "2026-03-02T09:00:00Z",
      "2026-03-02T10:00:00Z",
      { billable: true },
    );
    const entry = await created.json();
    const edited = await s.call(s.member, "PUT", `/time-entry/${entry.id}`, {
      startTime: "2026-03-02T09:00:00Z",
      endTime: "2026-03-02T12:00:00Z",
    });
    const listed = await s.call(
      s.member,
      "GET",
      `/time-entry/task/${s.task.id}`,
    );
    const single = await s.call(s.member, "GET", `/time-entry/${entry.id}`);
    for (const res of [edited, listed, single]) {
      const text = await res.text();
      expect(text).not.toMatch(/amount|rateMinor|cost/i);
      expect(withoutIds(text)).not.toContain("3000");
      expect(withoutIds(text)).not.toContain("9000");
    }
    expect(Object.keys(entry)).not.toEqual(
      expect.arrayContaining(["amountMinor"]),
    );

    const expense = await (
      await s.call(
        s.admin,
        "POST",
        `/costing/project/${s.project.id}/expenses`,
        { description: "Gloves", amountMinor: 4321, entryDate: "2026-03-03" },
      )
    ).json();
    await s.call(s.owner, "POST", `/costing/expense/${expense.id}/approve`, {});
    await s.call(s.owner, "PUT", `/costing/project/${s.project.id}/budget`, {
      budgets: [{ kind: "total", amountMinor: 777777 }],
    });
    await s.call(s.owner, "POST", `${s.w}/exports`, {
      from: "2026-03-01",
      to: "2026-03-31",
      format: "detail",
    });

    // Events reached every watched type, and none carries money.
    const types = new Set(published.map((event) => event.type));
    for (const type of [
      "costing.cost_entry_created",
      "costing.cost_entry_reversed",
      "costing.rate_changed",
      "costing.expense_submitted",
      "costing.expense_approved",
      "costing.budget_updated",
      "costing.exported",
    ]) {
      expect(types).toContain(type);
    }
    for (const event of published) {
      const text = JSON.stringify(event.data);
      expect(text).not.toMatch(MONEY_KEYS);
      for (const figure of ["3000", "9000", "4321", "777777", "Gloves"]) {
        expect(text).not.toContain(figure);
      }
    }

    // Webhooks only forward catalogued events: no costing event is one.
    expect(
      WEBHOOK_SOURCE_EVENTS.some((name) => name.startsWith("costing.")),
    ).toBe(false);

    // The ledger did get the money, for the cost routes to answer.
    const rows = await db
      .select()
      .from(costEntryTable)
      .where(and(eq(costEntryTable.projectId, s.project.id)));
    expect(rows.length).toBeGreaterThan(0);
  });
});
