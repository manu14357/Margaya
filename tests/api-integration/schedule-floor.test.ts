import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  projectTable,
  staffingAssignmentTable,
  workCenterTable,
  workspaceAppTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { resetPinBudgetMemory } from "../../apps/api/src/shared-device/pin-budget";
import { resetLockoutAuditMemory } from "../../apps/api/src/shared-device/unlock";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetSignInLockoutMemory } from "../../apps/api/src/utils/sign-in-lockout";
import { clearScreenCache } from "../../apps/api/src/wallboard/screen";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import {
  authPost,
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";
import { type Json, ok } from "./helpers/production-floor";
import { privateProject, scheduleScene } from "./helpers/schedule";

// The plan as the floor sees it: the read-only list of each work center, on
// a person's screen, on a shared device and on a wall.

const centerOf = (schedule: Json, id: string): Json =>
  schedule.workCenters.find((row: Json) => row.id === id);

const turnOff = (workspaceId: string, appKey: "scheduling") =>
  db
    .update(workspaceAppTable)
    .set({ enabled: false })
    .where(
      and(
        eq(workspaceAppTable.workspaceId, workspaceId),
        eq(workspaceAppTable.appKey, appKey),
      ),
    );

describe("the floor's schedule", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("says what runs, what comes next and when", async () => {
    const s = await scheduleScene();
    const second = await s.order();
    // Before the first plan there is a list without times.
    const before = await ok(await s.api("GET", "/floor"));
    expect(before.plannedAt).toBeNull();
    expect(centerOf(before, s.saw).next).toHaveLength(2);
    expect(centerOf(before, s.saw).next[0]).toMatchObject({
      plannedStart: null,
      plannedLate: false,
    });

    await ok(await s.act(s.owner, s.first.cut, "start"));
    await s.run();
    const after = await ok(await s.api("GET", "/floor"));
    expect(after.plannedAt).not.toBeNull();
    const saw = centerOf(after, s.saw);
    expect(saw).toMatchObject({
      name: "Saw",
      timeZone: "Europe/Berlin",
      down: false,
      waitingCount: 1,
    });
    expect(saw.running.map((card: Json) => card.id)).toEqual([s.first.cut]);
    expect(saw.next.map((card: Json) => card.id)).toEqual([second.cut]);
    expect(saw.next[0].plannedStart).not.toBeNull();
    // Nothing of the plan's workings is in it.
    expect(JSON.stringify(after)).not.toMatch(
      /"[A-Za-z]*(?:cost|rate|price|reason)[A-Za-z]*":/i,
    );
  });

  it("points people at the place they are put today", async () => {
    const s = await scheduleScene();
    const mia = await s.person("Mia");
    await db.insert(staffingAssignmentTable).values({
      workspaceId: s.workspaceId,
      workCenterId: s.laser,
      userId: mia.id,
      day: new Date().toISOString().slice(0, 10),
      createdBy: s.owner.id,
    });
    const station = async (as: typeof mia) =>
      (await ok(await s.api("GET", "/floor", undefined, as))).stationId;
    expect(await station(mia)).toBe(s.laser);
    expect(await station(s.owner)).toBeNull();
  });

  it("opens for everyone who may read it, and leaves hidden projects out", async () => {
    const s = await scheduleScene();
    await s.run();
    const viewer = await s.person("Vic", "viewer");
    const mia = await s.person("Mia");
    const guest = await s.person("Gus", "guest");
    const stranger = await createWorkspaceMember({ role: "owner" });
    const read = (as: typeof mia) => s.api("GET", "/floor", undefined, as);
    for (const person of [viewer, mia]) {
      expect(centerOf(await ok(await read(person)), s.saw).next).toHaveLength(
        1,
      );
    }
    for (const person of [guest, stranger.user]) {
      expect([403, 404]).toContain((await read(person)).status);
    }
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    const hidden = await ok(await read(mia));
    expect(centerOf(hidden, s.saw)).toMatchObject({
      running: [],
      next: [],
      waitingCount: 0,
    });
    expect(JSON.stringify(hidden)).not.toContain(s.first.number);
  });

  it("is closed while the app is off", async () => {
    const s = await scheduleScene();
    await turnOff(s.workspaceId, "scheduling");
    expect((await s.api("GET", "/floor")).status).toBe(403);
  });
});

describe("the schedule on a wallboard", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    clearScreenCache();
  });

  async function wall() {
    const s = await scheduleScene();
    await ok(await s.act(s.owner, s.first.cut, "start"));
    const second = await s.order();
    const elsewhere = await privateProject(s.workspaceId);
    const other = await s.order({ projectId: elsewhere.id });
    await s.run();
    const created = await ok(
      await s.request(s.owner, "POST", `/wallboard/project/${s.project.id}`, {
        name: "Line",
        slides: [
          { source: "schedule", dwellSeconds: 20 },
          { source: "board", dwellSeconds: 20 },
        ],
      }),
    );
    const screen = `/wallboard-screen/${created.token}`;
    const get = (path = "") => {
      clearScreenCache();
      return s.request(s.owner, "GET", `${screen}${path}`);
    };
    return { ...s, second, other, get };
  }

  it("shows each work center's next work, of this project alone", async () => {
    const s = await wall();
    const summary = await ok(await s.get());
    expect(summary.slides[0]).toMatchObject({
      index: 0,
      source: "schedule",
      name: null,
      layout: "schedule",
    });
    const content = await ok(await s.get("/slides/0"));
    const saw = content.schedule.workCenters.find(
      (row: Json) => row.name === "Saw",
    );
    expect(saw).toMatchObject({
      down: false,
      running: [{ order: s.first.number, operation: "Cut" }],
      next: [{ order: s.second.number, operation: "Cut", plannedLate: false }],
      moreCount: 0,
    });
    expect(saw.next[0].start).not.toBeNull();
    const text = JSON.stringify(content);
    expect(text).not.toContain(s.other.number);
    // No ids of records or people, and no names of people.
    for (const secret of [s.first.cut, s.first.id, s.saw, s.owner.id]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toContain(s.owner.name);
  });

  it("shows idle work centers last, marked idle (P5-12)", async () => {
    const s = await wall();
    await db
      .insert(workCenterTable)
      .values({ workspaceId: s.workspaceId, name: "Idle" });
    const rows: Json[] = (await ok(await s.get("/slides/0"))).schedule
      .workCenters;
    const idle = rows.find((row) => row.name === "Idle");
    expect(idle).toMatchObject({ idle: true, running: [], next: [] });
    expect(rows.find((row) => row.name === "Saw")).toMatchObject({
      idle: false,
    });
    const firstIdle = rows.findIndex((row) => row.idle);
    expect(rows.slice(firstIdle).every((row) => row.idle)).toBe(true);
  });

  it("goes when the app is off or its owner may not read the plan", async () => {
    const s = await wall();
    await db
      .update(workspaceUserTable)
      .set({ role: "operator" })
      .where(
        and(
          eq(workspaceUserTable.workspaceId, s.workspaceId),
          eq(workspaceUserTable.userId, s.owner.id),
        ),
      );
    const kept = async () =>
      (await ok(await s.get())).slides.map((slide: Json) => slide.source);
    // Operators read orders, not the schedule.
    expect(await kept()).toEqual(["board"]);
    expect((await s.get("/slides/0")).status).toBe(404);
    await db
      .update(workspaceUserTable)
      .set({ role: "owner" })
      .where(eq(workspaceUserTable.userId, s.owner.id));
    expect(await kept()).toEqual(["schedule", "board"]);
    await turnOff(s.workspaceId, "scheduling");
    expect(await kept()).toEqual(["board"]);
    expect((await s.get("/slides/0")).status).toBe(404);
  });
});

const PASSWORD = "correct horse battery staple";
const PIN = "482915";

/** The cookies a browser holds after `response`, on top of `cookie`. */
function keep(cookie: string, response: Response) {
  const jar = new Map(
    cookie
      .split("; ")
      .filter(Boolean)
      .map((pair) => [pair.split("=")[0] ?? "", pair] as const),
  );
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(";")[0] ?? "";
    const name = pair.split("=")[0] ?? "";
    if (pair.endsWith("=") || /max-age=0/i.test(line)) jar.delete(name);
    else jar.set(name, pair);
  }
  return [...jar.values()].join("; ");
}

/** A tablet unlocked by an owner, for everything or for one project. */
async function tablet(limited: boolean) {
  const s = await scheduleScene();
  const elsewhere = await privateProject(s.workspaceId);
  const other = await s.order({ projectId: elsewhere.id });
  await s.run();
  vi.restoreAllMocks();
  const { app } = createApp();
  const email = "floor.lead@example.com";
  const lead = await signUpWithSession(app, email);
  await db.insert(workspaceUserTable).values({
    workspaceId: s.workspaceId,
    userId: lead.user.id,
    role: "owner",
    joinedAt: new Date(),
  });
  const call = (cookie: string, method: string, path: string, body?: Json) =>
    app.request(path, {
      method,
      headers: {
        cookie,
        Origin: ORIGIN,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body && JSON.stringify(body),
    });
  const devices = `/api/shared-device/workspace/${s.workspaceId}`;
  await ok(
    await call(lead.cookie, "PUT", `${devices}/settings`, {
      enabled: true,
      pinRequired: false,
      idleMinutes: 2,
    }),
  );
  await ok(
    await call(lead.cookie, "PUT", "/api/shared-device/pin", { pin: PIN }),
  );
  const { setupCode } = await ok(
    await call(lead.cookie, "POST", `${devices}/devices`, {
      name: "Saw tablet",
      ...(limited ? { projectIds: [elsewhere.id] } : {}),
    }),
  );
  let cookie = "";
  for (const [path, body] of [
    ["/sign-in/email", { email, password: PASSWORD }],
    ["/shared-device/redeem", { code: setupCode }],
    ["/shared-device/unlock", { userId: lead.user.id, pin: PIN }],
  ] as const) {
    const response = await authPost(app, path, body, { cookie });
    expect(response.status, path).toBe(200);
    cookie = keep(cookie, response);
  }
  return {
    ...s,
    other,
    tap: (method: string, path: string, body?: Json) =>
      call(cookie, method, `/api/scheduling/${s.workspaceId}${path}`, body),
    elsewhere: (path: string) => call(cookie, "GET", path),
  };
}

describe("the schedule on a shared device", () => {
  beforeEach(async () => {
    await resetInstanceState();
    resetSignInLockoutMemory();
    resetRateLimitMemory();
    resetLockoutAuditMemory();
    resetPinBudgetMemory();
  });

  it("reads the floor's list and nothing else of the app", async () => {
    const s = await tablet(false);
    const schedule = await ok(await s.tap("GET", "/floor"));
    expect(centerOf(schedule, s.saw).next).toHaveLength(2);
    // The owner could do all of this at a desk.
    for (const [method, path, body] of [
      ["GET", "/plan"],
      ["GET", "/plan/state"],
      ["GET", `/plan/operations/${s.first.cut}`],
      ["GET", "/capacity"],
      ["GET", "/staffing"],
      ["GET", "/settings"],
      ["GET", "/calendars"],
      ["POST", "/floor", {}],
      ["POST", "/plan/run", {}],
      ["POST", "/plan/publish", {}],
      ["POST", `/plan/orders/${s.first.id}/what-if`, {}],
      ["PATCH", `/plan/orders/${s.first.id}`, { deadline: "hard" }],
      ["PATCH", "/settings", { autoPlan: false }],
    ] as const) {
      const { status } = await s.tap(method, path, body);
      expect([`${method} ${path}`, status]).toEqual([`${method} ${path}`, 403]);
    }
    expect((await s.elsewhere("/api/scheduling/other/floor")).status).toBe(403);
  });

  it("shows a device of one project that project's work", async () => {
    const s = await tablet(true);
    const schedule = await ok(await s.tap("GET", "/floor"));
    expect(centerOf(schedule, s.saw).next.map((card: Json) => card.id)).toEqual(
      [s.other.cut],
    );
    expect(JSON.stringify(schedule)).not.toContain(s.first.number);
  });
});
