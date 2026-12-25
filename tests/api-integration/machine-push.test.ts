import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  machineSignalTable,
  machineSourceTable,
  machineStateLogTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { watchMachines } from "../../apps/api/src/machine-signal/jobs";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import {
  ago,
  iso,
  machineScene,
  minutesOf,
  sourceRow,
  stateLog,
  switchMaintenance,
} from "./helpers/machine-signals";
import { type Json, ok } from "./helpers/production-floor";

// The endpoint machines send to is public: a key is all that guards it.

const MINUTE = 60_000;

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("the push endpoint as a security boundary", () => {
  it("gives every key that is no good the same answer", async () => {
    const s = await machineScene();
    const signal = { id: "a", state: "running" };
    const off = await s.add(s.laser);
    await ok(
      await s.call(s.owner, "PATCH", `/sources/${off.id}`, { active: false }),
    );
    const replaced = s.machine.key;
    const fresh = await ok(
      await s.call(s.owner, "POST", `/sources/${s.machine.id}/key`),
    );
    const answers = [
      await s.push(null, signal),
      await s.push("", signal),
      await s.push("mgm_wrong", signal),
      await s.push(`mgm_${"x".repeat(43)}`, signal),
      await s.push(off.key, signal),
      await s.push(replaced, signal),
      await s.push(null, signal, { Authorization: `Basic ${fresh.key}` }),
      await s.push(null, signal, { "X-Api-Key": fresh.key }),
      // A wrong key learns nothing about the body, either.
      await s.push("mgm_wrong", { nonsense: true }),
      await s.push("mgm_wrong", { id: "x".repeat(100_000) }),
    ];
    const seen = new Set<string>();
    for (const answer of answers) {
      seen.add(
        JSON.stringify([
          answer.status,
          await answer.text(),
          answer.headers.get("www-authenticate"),
          answer.headers.get("cache-control"),
        ]),
      );
    }
    expect([...seen]).toEqual([
      JSON.stringify([
        401,
        "Unknown or inactive machine key",
        "Bearer",
        "no-store",
      ]),
    ]);
    expect(await db.select().from(machineSignalTable)).toEqual([]);

    await ok(await s.push(fresh.key, signal));
    // With Maintenance off the good key is no good either.
    await switchMaintenance(s.workspaceId, false);
    expect((await s.push(fresh.key, { ...signal, id: "b" })).status).toBe(401);
  });

  it("answers without a name or an id of the workspace", async () => {
    const s = await machineScene();
    const answer = await s.push(s.machine.key, { id: "a", state: "idle" });
    expect(await ok(answer)).toEqual({
      accepted: 1,
      repeated: 0,
      late: 0,
      refused: [],
      state: "idle",
      since: expect.any(String),
      serverTime: expect.any(String),
    });
    expect(answer.headers.get("cache-control")).toBe("no-store");
  });

  it("counts a signal sent right after the machine was added", async () => {
    const s = await machineScene();
    const before = Date.now();
    const { source, key } = await ok(
      await s.call(s.owner, "POST", "/sources", {
        workCenterId: s.laser,
        name: "Laser",
      }),
    );
    // Added and heard by one clock, also when the database's runs ahead.
    const { createdAt } = await sourceRow(source.id);
    expect(createdAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(createdAt.getTime()).toBeLessThanOrEqual(Date.now());
    const answer = await ok(await s.push(key, { id: "a", state: "running" }));
    expect(answer).toMatchObject({ accepted: 1, late: 0 });
  });

  it("stores only the hash, and shows the key once", async () => {
    const s = await machineScene();
    const { key, id } = s.machine;
    expect(key).toMatch(/^mgm_.{43}$/);
    const row = await sourceRow(id);
    expect(JSON.stringify(row)).not.toContain(key);
    const list = await (await s.call(s.owner, "GET", "/machines")).text();
    expect(list).not.toContain(key);
    expect(list).not.toContain(row.keyHash);
    expect(list).toContain(row.keyPrefix);
    await ok(
      await s.call(s.owner, "PATCH", `/sources/${id}`, { name: "Sensor 2" }),
    );
    await ok(await s.call(s.owner, "POST", `/sources/${id}/key`));
    const audit = await vi.waitFor(async () => {
      const rows = (await db.select().from(auditLogTable)).filter(
        ({ action }) => action.startsWith("machine."),
      );
      expect(rows.map(({ action }) => action).sort()).toEqual([
        "machine.source_created",
        "machine.source_key_replaced",
        "machine.source_updated",
      ]);
      return JSON.stringify(rows);
    });
    expect(audit).not.toContain("mgm_");
    expect(audit).not.toContain(row.keyHash);
  });

  it("writes no key and no body to the logs", async () => {
    const s = await machineScene();
    const lines: string[] = [];
    for (const method of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => {
        lines.push(args.map((arg) => JSON.stringify(arg)).join(" "));
      });
    }
    const send = (key: string, body: Json) => s.push(key, body);
    await send(s.machine.key, { id: "a", state: "down", note: "Door 7 open" });
    await send(s.machine.key, { id: "b", state: "melting" });
    await send("mgm_almost_right", { id: "c", state: "idle" });
    const all = lines.join("\n");
    expect(all).not.toContain("mgm_");
    expect(all).not.toContain("Door 7");
  });

  it("limits one machine, and one address before it looks up a key", async () => {
    const s = await machineScene();
    // The window may turn over once on the way.
    const flood = async (key: string, most: number) => {
      for (let sent = 0; sent < most * 2 + 2; sent += 1) {
        const answer = await s.push(key, { id: "same", state: "idle" });
        if (answer.status === 429) return answer;
      }
      return null;
    };
    const machine = await flood(s.machine.key, 120);
    expect(Number(machine?.headers.get("retry-after"))).toBeGreaterThan(0);

    resetRateLimitMemory();
    expect(await flood("mgm_guess", 1200)).not.toBeNull();
    // Over the limit a right key gets the same answer as a wrong one.
    for (const key of ["mgm_guess", s.machine.key]) {
      const answer = await s.push(key, { id: "late", state: "idle" });
      expect(answer.status).toBe(429);
    }
  });

  it("bounds the body and refuses what it does not know", async () => {
    const s = await machineScene();
    const good = { id: "a", state: "running" };
    const big = await s.push(s.machine.key, {
      signals: [{ ...good, note: "x".repeat(70_000) }],
    });
    expect(big.status).toBe(413);
    const many = Array.from({ length: 101 }, (_, n) => ({
      ...good,
      id: `${n}`,
    }));
    for (const body of [
      {},
      { id: "a" },
      { state: "running" },
      { ...good, id: "" },
      { ...good, id: "x".repeat(101) },
      { ...good, state: "on fire" },
      { ...good, note: "x".repeat(201) },
      { ...good, at: "yesterday" },
      { ...good, workCenterId: s.laser },
      { signals: [] },
      { signals: [good], workspaceId: s.workspaceId },
      { signals: many },
    ] as Json[]) {
      const shown = JSON.stringify(body).slice(0, 80);
      const answer = await s.push(s.machine.key, body);
      expect([answer.status, shown]).toEqual([400, shown]);
    }
    expect(await db.select().from(machineSignalTable)).toEqual([]);
    expect(await stateLog(s.machine.id)).toEqual([]);
  });
});

describe("signals", () => {
  it("records changes of state, and the same state only as a sign of life", async () => {
    const s = await machineScene();
    const answer = await s.send(
      ["running", 60],
      ["running", 50],
      ["idle", 40],
      ["down", 30],
      ["running", 10],
      ["running", 5],
    );
    expect(answer).toMatchObject({ accepted: 6, state: "running" });
    const stretches = await stateLog(s.machine.id);
    expect(stretches.map((one) => [one.state, minutesOf(one)])).toEqual([
      ["running", 20],
      ["idle", 10],
      ["down", 20],
      ["running", 10],
    ]);
    const { lastSignalAt } = await sourceRow(s.machine.id);
    expect(minutesOf({ startedAt: lastSignalAt ?? undefined })).toBe(5);
  });

  it("ignores a repeated request", async () => {
    const s = await machineScene();
    const body = {
      signals: [
        { id: "1", state: "running", at: iso(20) },
        { id: "2", state: "down", at: iso(10) },
      ],
    };
    await ok(await s.push(s.machine.key, body));
    const before = await stateLog(s.machine.id);
    expect(await ok(await s.push(s.machine.key, body))).toMatchObject({
      accepted: 0,
      repeated: 2,
      state: "down",
    });
    // The same id with another state is still the same signal.
    expect(
      await ok(await s.push(s.machine.key, { id: "2", state: "running" })),
    ).toMatchObject({ accepted: 0, repeated: 1, state: "down" });
    expect(await stateLog(s.machine.id)).toEqual(before);
  });

  it("takes the same request sent many times at once as one", async () => {
    const s = await machineScene();
    const body = {
      signals: [
        { id: "1", state: "running", at: iso(20) },
        { id: "2", state: "idle", at: iso(10) },
      ],
    };
    const answers = await Promise.all(
      Array.from({ length: 6 }, async () =>
        ok(await s.push(s.machine.key, body)),
      ),
    );
    const sum = (field: string) =>
      answers.reduce((total, answer) => total + answer[field], 0);
    expect([sum("accepted"), sum("repeated")]).toEqual([2, 10]);
    expect(await stateLog(s.machine.id)).toHaveLength(2);
  });

  it("never rewrites closed history with a late signal", async () => {
    const s = await machineScene();
    await s.send(["running", 60], ["idle", 30]);
    const before = await stateLog(s.machine.id);
    expect(await s.send(["down", 45], ["offline", 31])).toMatchObject({
      accepted: 0,
      late: 2,
      state: "idle",
    });
    expect(await stateLog(s.machine.id)).toEqual(before);
    // Nor does it reach back before the machine was set up.
    await db.delete(machineStateLogTable);
    await db
      .update(machineSourceTable)
      .set({ createdAt: ago(100), lastSignalAt: null, stateSince: null })
      .where(eq(machineSourceTable.id, s.machine.id));
    expect(await s.send(["running", 120])).toMatchObject({ late: 1 });
  });

  it("refuses a wrong clock, tells the sender and shows it to managers", async () => {
    const s = await machineScene();
    const problem = async () =>
      (await ok(await s.call(s.owner, "GET", "/machines"))).items[0].problem;
    const ahead = new Date(Date.now() + 10 * MINUTE).toISOString();
    expect(
      await ok(
        await s.push(s.machine.key, { id: "x", state: "running", at: ahead }),
      ),
    ).toMatchObject({
      accepted: 0,
      refused: [{ id: "x", reason: "clock_ahead" }],
      state: "offline",
    });
    expect((await problem()).kind).toBe("clock_ahead");
    const old = { id: "y", state: "running", at: iso(3 * 24 * 60 + 5) };
    await ok(await s.push(s.machine.key, old));
    expect((await problem()).kind).toBe("too_old");
    expect(await stateLog(s.machine.id)).toEqual([]);
    // Its id is not used up: the corrected signal counts.
    expect(
      await ok(await s.push(s.machine.key, { id: "x", state: "running" })),
    ).toMatchObject({ accepted: 1 });
    expect(await problem()).toBeNull();
    // A little ahead is a normal clock: it counts as now.
    const soon = new Date(Date.now() + MINUTE).toISOString();
    await ok(await s.push(s.machine.key, { id: "z", state: "idle", at: soon }));
    const { lastSignalAt } = await sourceRow(s.machine.id);
    expect(lastSignalAt?.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("publishes one change with ids and states, and no note", async () => {
    const s = await machineScene();
    const events: Json[] = [];
    await subscribeToEvent<Json>("machine.state_changed", async (data) => {
      if (data) events.push(data);
    });
    await ok(
      await s.push(s.machine.key, {
        signals: [
          { id: "1", state: "running", at: iso(9) },
          { id: "2", state: "idle", at: iso(8) },
          { id: "3", state: "down", at: iso(7), note: "Alarm 12" },
        ],
      }),
    );
    await s.send(["down", 2]);
    await vi.waitFor(() => expect(events.length).toBeGreaterThan(0));
    expect(events).toEqual([
      {
        workspaceId: s.workspaceId,
        workCenterId: s.saw,
        state: "down",
        previousState: "offline",
        since: expect.any(String),
        userId: null,
      },
    ]);
  });
});

describe("going offline", () => {
  it("marks a quiet machine offline from its last signal, once", async () => {
    const s = await machineScene({ offlineAfterMinutes: 10 });
    await s.send(["running", 30], ["running", 12]);
    expect(await watchMachines()).toMatchObject({ offline: 1 });
    expect(await watchMachines()).toMatchObject({ offline: 0 });
    const stretches = await stateLog(s.machine.id);
    expect(stretches.map((one) => [one.state, minutesOf(one)])).toEqual([
      ["running", 18],
      ["offline", 12],
    ]);
    await s.send(["running", 1]);
    expect((await sourceRow(s.machine.id)).state).toBe("running");
  });

  it("leaves one alone that was heard in time, or never", async () => {
    const s = await machineScene({ offlineAfterMinutes: 10 });
    expect(await watchMachines()).toMatchObject({ offline: 0 });
    await s.send(["idle", 9]);
    expect(await watchMachines()).toMatchObject({ offline: 0 });
  });

  it("goes offline with the app off, too", async () => {
    const s = await machineScene({ offlineAfterMinutes: 10 });
    await s.send(["running", 12]);
    await switchMaintenance(s.workspaceId, false);
    expect(await watchMachines()).toMatchObject({ offline: 1 });
  });

  it("checks again under the lock: a signal that just came in wins", async () => {
    const s = await machineScene({ offlineAfterMinutes: 10 });
    await s.send(["running", 30]);
    await Promise.all([watchMachines(), s.send(["idle", 0]), watchMachines()]);
    expect((await sourceRow(s.machine.id)).state).toBe("idle");
    const open = (await stateLog(s.machine.id)).filter((one) => !one.endedAt);
    expect(open).toHaveLength(1);
  });
});
