import { and, eq, like } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  contractorTable,
  customerTable,
  maintenanceOrderTable,
  notificationTable,
  projectTable,
  serviceJobTable,
  suggestionTable,
  taskTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import { hoursScene } from "./helpers/people-hours";
import { type Json, ok, type User } from "./helpers/production-floor";

// Contractors and partners, the orders and jobs they work on, and the
// suggestion box, from real rows: who may read and change what, the app
// gate, workspace walls, reverse states, and that nobody learns who sent an
// anonymous idea.

const heard: { type: string; data: Json }[] = [];

beforeAll(async () => {
  for (const type of [
    "suggestion.created",
    "suggestion.answered",
    "suggestion.converted",
    "contractor.created",
    "contractor.updated",
    "contractor.task_linked",
    "people.changed",
  ]) {
    await subscribeToEvent<Json>(type, async (data) => {
      heard.push({ type, data });
    });
  }
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetTestDatabase();
  heard.length = 0;
});

const day = (offset = 0) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function scene() {
  const s = await hoursScene({ apps: ["maintenance", "service"] });
  // The scene writes its tasks straight to the table; real routes count on.
  await db
    .update(projectTable)
    .set({ lastTaskNumber: 100 })
    .where(eq(projectTable.id, s.project.id));
  const send = (as: User, method: string, path: string, body?: Json) =>
    s.request(as, method, `${s.people}/${path}`, body);
  const contractor = async (body: Json = {}) =>
    (
      await ok(
        await send(s.admin, "POST", "contractors", {
          name: "Wes Welder",
          company: "Weld Works",
          email: "wes@weld.example",
          phone: "+1 555 0100",
          ...body,
        }),
      )
    ).id as string;
  /** A maintenance order through the real route, and its task. */
  const order = async (plannedStart?: string) => {
    const res = await s.request(s.owner, "POST", "/maintenance/orders", {
      projectId: s.project.id,
      title: "W leak at press 2",
      ...(plannedStart ? { plannedStart } : {}),
    });
    const body = await ok(res);
    const [row] = await db
      .select()
      .from(maintenanceOrderTable)
      .where(eq(maintenanceOrderTable.id, body.id as string));
    if (!row) throw new Error("order");
    return row;
  };
  /** A service job straight in the table: only its task matters here. */
  const job = async () => {
    const [customer] = await db
      .insert(customerTable)
      .values({
        workspaceId: s.workspaceId,
        number: "CU-W",
        name: "W Customer",
        currency: "USD",
      })
      .returning();
    const task = await s.task("W pump repair", s.project.id, 50);
    const [row] = await db
      .insert(serviceJobTable)
      .values({
        workspaceId: s.workspaceId,
        number: "SJ-W1",
        taskId: task.id,
        customerId: customer?.id ?? "",
        currency: "USD",
      })
      .returning();
    if (!row) throw new Error("job");
    return row;
  };
  return { ...s, send, contractor, order, job };
}

describe("contractors", () => {
  it("lets People keepers add and change them; readers see no contact details", async () => {
    const s = await scene();
    const id = await s.contractor({
      accessFrom: day(-1),
      accessUntil: day(5),
    });
    // Members read People records but don't keep them.
    for (const as of [s.mia, s.viewer]) {
      const list = await ok(await s.send(as, "GET", "contractors"));
      expect(list.contractors).toHaveLength(1);
      expect(list.contractors[0]).toMatchObject({
        name: "Wes Welder",
        email: null,
        phone: null,
        onSiteToday: true,
      });
      const one = await ok(await s.send(as, "GET", `contractors/${id}`));
      expect(one.notes).toBeNull();
      expect(
        (await s.send(as, "POST", "contractors", { name: "W Nope" })).status,
      ).toBe(403);
      expect(
        (await s.send(as, "PATCH", `contractors/${id}`, { name: "W" })).status,
      ).toBe(403);
      expect((await s.send(as, "DELETE", `contractors/${id}`)).status).toBe(
        403,
      );
    }
    const kept = await ok(await s.send(s.admin, "GET", `contractors/${id}`));
    expect(kept).toMatchObject({
      email: "wes@weld.example",
      phone: "+1 555 0100",
    });
    // Contact details never travel in events.
    const created = heard.find((one) => one.type === "contractor.created");
    expect(JSON.stringify(created?.data)).not.toContain("wes@weld.example");
    expect(
      heard.some(
        (one) =>
          one.type === "people.changed" && one.data.recordType === "contractor",
      ),
    ).toBe(true);
    expect(
      (
        await s.send(s.admin, "POST", "contractors", {
          name: "W Backwards",
          accessFrom: day(3),
          accessUntil: day(1),
        })
      ).status,
    ).toBe(422);
    const audit = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.action, "contractor.created"));
    expect(audit).toHaveLength(1);
  });

  it("filters who is on site today, and deactivates and activates", async () => {
    const s = await scene();
    const now = await s.contractor({ name: "W Today" });
    const later = await s.contractor({
      name: "W Later",
      accessFrom: day(10),
    });
    const onSite = await ok(
      await s.send(s.mia, "GET", "contractors?onSite=true"),
    );
    expect(onSite.contractors.map((c: Json) => c.id)).toEqual([now]);
    await ok(
      await s.send(s.admin, "PATCH", `contractors/${now}`, { active: false }),
    );
    expect(
      (await ok(await s.send(s.mia, "GET", "contractors"))).contractors.map(
        (c: Json) => c.id,
      ),
    ).toEqual([later]);
    expect(
      (
        await ok(await s.send(s.mia, "GET", "contractors?inactive=true"))
      ).contractors.map((c: Json) => c.id),
    ).toHaveLength(2);
    expect(
      (await ok(await s.send(s.mia, "GET", "contractors?onSite=true")))
        .contractors,
    ).toEqual([]);
    await ok(
      await s.send(s.admin, "PATCH", `contractors/${now}`, { active: true }),
    );
    expect(
      (await ok(await s.send(s.mia, "GET", "contractors?q=today"))).contractors,
    ).toHaveLength(1);
  });

  it("holds skills until a day, and shows when they run out", async () => {
    const s = await scene();
    const id = await s.contractor();
    const skill = (
      await ok(
        await s.send(s.admin, "POST", "skills", { name: "W Confined space" }),
      )
    ).id as string;
    const set = (expiresOn: string | null) =>
      s.send(s.admin, "PUT", `contractors/${id}/skills`, {
        skillId: skill,
        expiresOn,
      });
    expect((await ok(await set(day(-1)))).skills[0]).toMatchObject({
      skillId: skill,
      state: "expired",
    });
    expect((await ok(await set(day(400)))).skills[0].state).toBe("valid");
    expect((await ok(await set(null))).skills[0]).toMatchObject({
      expiresOn: null,
      state: "valid",
    });
    expect(
      (
        await s.send(s.mia, "PUT", `contractors/${id}/skills`, {
          skillId: skill,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await s.send(s.admin, "PUT", `contractors/${id}/skills`, {
          skillId: "nope",
        })
      ).status,
    ).toBe(404);
    await ok(
      await s.send(s.admin, "DELETE", `contractors/${id}/skills/${skill}`),
    );
    expect(
      (await ok(await s.send(s.admin, "GET", `contractors/${id}`))).skills,
    ).toEqual([]);
    expect(
      (await s.send(s.admin, "DELETE", `contractors/${id}/skills/${skill}`))
        .status,
    ).toBe(404);
  });

  it("stays inside its workspace and behind the People app", async () => {
    const s = await scene();
    const id = await s.contractor();
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect([403, 404]).toContain(
      (await s.send(stranger, "GET", "contractors")).status,
    );
    expect([403, 404]).toContain(
      (await s.send(stranger, "GET", `contractors/${id}`)).status,
    );
    // Guests don't see People at all.
    expect((await s.send(s.guest, "GET", "contractors")).status).toBe(404);
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "people"),
        ),
      );
    const off = await s.send(s.admin, "GET", "contractors");
    expect(off.status).toBe(403);
    expect((await off.json()).code).toBe("APP_DISABLED");
  });
});

describe("contractors on orders and jobs", () => {
  it("links, warns, refuses and unlinks", async () => {
    const s = await scene();
    const order = await s.order(
      new Date(Date.now() + 20 * 86_400_000).toISOString(),
    );
    const path = `tasks/${order.taskId}/contractors`;
    const short = await s.contractor({
      name: "W Short",
      accessFrom: day(-2),
      accessUntil: day(2),
    });
    // Members update maintenance orders and read People.
    const linked = await ok(
      await s.send(s.mia, "POST", path, { contractorId: short }),
    );
    expect(linked.plannedOn).toBe(day(20));
    expect(linked.contractors).toHaveLength(1);
    expect(linked.contractors[0].warnings).toEqual(["no_access_planned"]);
    expect(linked.contractors[0].email).toBeNull();
    // Twice is still once.
    expect(
      (await ok(await s.send(s.mia, "POST", path, { contractorId: short })))
        .contractors,
    ).toHaveLength(1);
    // Viewers read the list but don't change it.
    expect(
      (await ok(await s.send(s.viewer, "GET", path))).contractors,
    ).toHaveLength(1);
    expect(
      (await s.send(s.viewer, "POST", path, { contractorId: short })).status,
    ).toBe(403);
    // An inactive contractor goes on no new order.
    const gone = await s.contractor({ name: "W Gone" });
    await ok(
      await s.send(s.admin, "PATCH", `contractors/${gone}`, { active: false }),
    );
    expect(
      (await s.send(s.mia, "POST", path, { contractorId: gone })).status,
    ).toBe(422);
    // Plain tasks take no contractors.
    expect(
      (
        await s.send(s.mia, "POST", `tasks/${s.first.id}/contractors`, {
          contractorId: short,
        })
      ).status,
    ).toBe(422);
    // A contractor on an order is made inactive, not deleted.
    expect(
      (await s.send(s.admin, "DELETE", `contractors/${short}`)).status,
    ).toBe(409);
    const detail = await ok(await s.send(s.mia, "GET", `contractors/${short}`));
    expect(detail.tasks).toEqual([
      expect.objectContaining({
        id: order.taskId,
        kind: "maintenance_order",
        recordId: order.id,
      }),
    ]);
    // A restricted project hides the order, and the link with it.
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    expect((await s.send(s.mia, "GET", path)).status).toBe(404);
    expect(
      (await ok(await s.send(s.mia, "GET", `contractors/${short}`))).tasks,
    ).toEqual([]);
    await db
      .update(projectTable)
      .set({ visibility: "public" })
      .where(eq(projectTable.id, s.project.id));
    await ok(await s.send(s.mia, "DELETE", `${path}/${short}`));
    expect((await s.send(s.mia, "DELETE", `${path}/${short}`)).status).toBe(
      404,
    );
    await ok(await s.send(s.admin, "DELETE", `contractors/${short}`));
    expect(
      await db
        .select()
        .from(contractorTable)
        .where(eq(contractorTable.id, short)),
    ).toEqual([]);
  });

  it("takes contractors on service jobs, and hides orders while their app is off", async () => {
    const s = await scene();
    const job = await s.job();
    const id = await s.contractor();
    const path = `tasks/${job.taskId}/contractors`;
    await ok(await s.send(s.mia, "POST", path, { contractorId: id }));
    expect(
      (await ok(await s.send(s.mia, "GET", `contractors/${id}`))).tasks[0],
    ).toMatchObject({ kind: "service_job", recordId: job.id });
    expect((await s.send(s.viewer, "DELETE", `${path}/${id}`)).status).toBe(
      403,
    );
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "service"),
        ),
      );
    expect((await s.send(s.mia, "GET", path)).status).toBe(404);
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect([403, 404]).toContain((await s.send(stranger, "GET", path)).status);
    expect(heard.some((one) => one.type === "contractor.task_linked")).toBe(
      true,
    );
    const missing = await s.send(s.mia, "GET", "tasks/nope/contractors");
    expect(missing.status).toBe(404);
    const task = await db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, job.taskId));
    expect(task).toHaveLength(1);
  });
});

describe("the suggestion box", () => {
  it("keeps an anonymous author from reviewers, events, notices and the audit log", async () => {
    const s = await scene();
    const sent = await ok(
      await s.send(s.mia, "POST", "suggestions", {
        title: "W quieter compressor",
        body: "Move it behind the wall.",
        anonymous: true,
      }),
    );
    const id = sent.id as string;
    const mine = await ok(await s.send(s.mia, "GET", "suggestions"));
    expect(mine.suggestions[0]).toMatchObject({
      id,
      mine: true,
      anonymous: true,
      author: expect.objectContaining({ id: s.mia.id }),
    });
    const all = await ok(await s.send(s.admin, "GET", "suggestions?scope=all"));
    expect(all.suggestions[0]).toMatchObject({ id, mine: false, author: null });
    expect(JSON.stringify(all)).not.toContain(s.mia.id);
    const one = await ok(await s.send(s.admin, "GET", `suggestions/${id}`));
    expect(one.author).toBeNull();
    const created = heard.find((h) => h.type === "suggestion.created");
    expect(created).toBeDefined();
    expect(JSON.stringify(created?.data)).not.toContain(s.mia.id);
    await vi.waitFor(async () => {
      const notices = await db
        .select()
        .from(notificationTable)
        .where(eq(notificationTable.type, "suggestion_received"));
      expect(notices.length).toBeGreaterThan(0);
      for (const notice of notices) {
        expect(notice.actorId).toBeNull();
        expect(JSON.stringify(notice)).not.toContain(s.mia.id);
        expect(notice.userId).not.toBe(s.mia.id);
      }
    });
    // Answered and turned into a task: the author hears, nobody learns who.
    await ok(
      await s.send(s.admin, "POST", `suggestions/${id}/answer`, {
        answer: "Good one.",
      }),
    );
    const done = await ok(
      await s.send(s.admin, "POST", `suggestions/${id}/task`, {
        projectId: s.project.id,
      }),
    );
    expect(done).toMatchObject({ status: "closed", author: null });
    expect(done.task).toMatchObject({ title: "W quieter compressor" });
    const [task] = await db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, done.task.id as string));
    expect(task?.createdBy ?? null).not.toBe(s.mia.id);
    expect(
      (
        await s.send(s.admin, "POST", `suggestions/${id}/task`, {
          projectId: s.project.id,
        })
      ).status,
    ).toBe(409);
    // The People hint too: no event names the author.
    for (const h of heard) {
      expect(JSON.stringify(h.data)).not.toContain(s.mia.id);
    }
    await vi.waitFor(async () => {
      const told = await db
        .select()
        .from(notificationTable)
        .where(eq(notificationTable.type, "suggestion_answered"));
      expect(told.length).toBeGreaterThanOrEqual(1);
      expect(told.every((notice) => notice.userId === s.mia.id)).toBe(true);
    });
    expect(
      await db
        .select()
        .from(auditLogTable)
        .where(like(auditLogTable.action, "suggestion%")),
    ).toEqual([]);
    const audit = await db.select().from(auditLogTable);
    expect(JSON.stringify(audit)).not.toContain("W quieter compressor");
    // The author sees the answer and the task in My ideas.
    const back = await ok(await s.send(s.mia, "GET", `suggestions/${id}`));
    expect(back).toMatchObject({ answer: "Good one.", status: "closed" });
  });

  it("names the author when sent with a name, and keeps roles apart", async () => {
    const s = await scene();
    const id = (
      await ok(
        await s.send(s.noah, "POST", "suggestions", { title: "W more light" }),
      )
    ).id as string;
    const all = await ok(await s.send(s.admin, "GET", "suggestions?scope=all"));
    expect(all.suggestions[0].author).toMatchObject({ id: s.noah.id });
    // Members see only their own ideas and can't review.
    expect((await s.send(s.mia, "GET", "suggestions?scope=all")).status).toBe(
      403,
    );
    expect(
      (await ok(await s.send(s.mia, "GET", "suggestions"))).suggestions,
    ).toEqual([]);
    expect((await s.send(s.mia, "GET", `suggestions/${id}`)).status).toBe(404);
    for (const action of ["answer", "close", "reopen"]) {
      expect(
        (
          await s.send(s.mia, "POST", `suggestions/${id}/${action}`, {
            answer: "x",
          })
        ).status,
      ).toBe(403);
    }
    // Viewers have no suggestion box.
    expect((await s.send(s.viewer, "GET", "suggestions")).status).toBe(403);
    expect(
      (await s.send(s.viewer, "POST", "suggestions", { title: "W" })).status,
    ).toBe(403);
    // Close and reopen.
    expect(
      (await ok(await s.send(s.admin, "POST", `suggestions/${id}/close`)))
        .status,
    ).toBe("closed");
    expect(
      (
        await ok(
          await s.send(s.admin, "GET", "suggestions?scope=all&status=open"),
        )
      ).suggestions,
    ).toEqual([]);
    expect(
      (await ok(await s.send(s.admin, "POST", `suggestions/${id}/reopen`)))
        .status,
    ).toBe("open");
    // The author withdraws an unanswered idea; nobody else can.
    expect((await s.send(s.mia, "DELETE", `suggestions/${id}`)).status).toBe(
      404,
    );
    await ok(await s.send(s.noah, "DELETE", `suggestions/${id}`));
    expect(
      await db.select().from(suggestionTable).where(eq(suggestionTable.id, id)),
    ).toEqual([]);
    // Other workspaces and a People app that is off.
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect([403, 404]).toContain(
      (await s.send(stranger, "GET", "suggestions")).status,
    );
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "people"),
        ),
      );
    expect((await s.send(s.noah, "GET", "suggestions")).status).toBe(403);
  });

  it("refuses a task in a project the reviewer can't add tasks to", async () => {
    const s = await scene();
    const id = (
      await ok(await s.send(s.mia, "POST", "suggestions", { title: "W idea" }))
    ).id as string;
    expect(
      (
        await s.send(s.admin, "POST", `suggestions/${id}/task`, {
          projectId: "nope",
        })
      ).status,
    ).toBe(404);
    // Only reviewers turn ideas into tasks.
    expect(
      (
        await s.send(s.mia, "POST", `suggestions/${id}/task`, {
          projectId: s.project.id,
        })
      ).status,
    ).toBe(403);
  });
});
