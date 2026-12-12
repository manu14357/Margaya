import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requiredApprovalsFor } from "../../apps/api/src/approval-policy/service";
import db from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  auditLogTable,
  departmentTable,
  memberAbsenceTable,
  memberProfileTable,
  recordEventTable,
  shiftTable,
  workCenterTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { absencesBetween } from "../../apps/api/src/people/service";
import { createApiKey } from "./helpers/api-keys";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import { type HoursScene, hoursScene } from "./helpers/people-hours";
import { type Json, ok, type User } from "./helpers/production-floor";

// The directory, profiles, departments, shifts and days away: who sees which
// field, every refusal, and what never leaves the app.

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetTestDatabase();
});

const get = (scene: HoursScene, as: User, path: string) =>
  scene.request(as, "GET", `${scene.people}/${path}`);
const send = (
  scene: HoursScene,
  as: User,
  method: string,
  path: string,
  body: Json = {},
) => scene.request(as, method, `${scene.people}/${path}`, body);
const patch = (scene: HoursScene, as: User, person: User, body: Json) =>
  send(scene, as, "PATCH", `people/${person.id}`, body);

/** Mia's profile with every kind of field filled in. */
async function filledScene() {
  const scene = await hoursScene();
  const field = async (body: Json) =>
    (await ok(await send(scene, scene.admin, "POST", "fields", body)))
      .id as string;
  const open = await field({ label: "Shirt size", type: "text" });
  const hidden = await field({
    label: "Badge code",
    type: "text",
    isPrivate: true,
  });
  const own = await field({
    label: "Emergency contact",
    type: "text",
    isPrivate: true,
    selfEditable: true,
  });
  await ok(
    await patch(scene, scene.admin, scene.mia, {
      title: "Welder",
      phone: "+49 30 1234",
      employeeNumber: "E-100",
      startedOn: "2020-02-29",
      weeklyHours: "35",
      privateNotes: "Reviewed in May",
      fields: { [open]: "M", [hidden]: "B-77", [own]: "Her sister" },
    }),
  );
  return { ...scene, fields: { open, hidden, own } };
}

const fieldValue = (person: Json, label: string) =>
  (person.fields as Json[]).find((field) => field.label === label)?.value;

describe("who sees which field", () => {
  it("gives each reader their part of a profile and nothing else", async () => {
    const scene = await filledScene();
    const read = async (as: User) =>
      ok(await get(scene, as, `people/${scene.mia.id}`));

    for (const reader of [scene.noah, scene.viewer]) {
      const person = await read(reader);
      expect(person).toMatchObject({
        title: "Welder",
        phone: "+49 30 1234",
        manager: { id: scene.lead.id },
        employeeNumber: null,
        startedOn: null,
        weeklyHours: null,
        privateNotes: null,
        sees: { employment: false, privateNotes: false },
        can: { edit: false, editOwn: false, planAbsence: false },
      });
      expect(fieldValue(person, "Shirt size")).toBe("M");
      expect(person.fields).toHaveLength(1);
      expect(JSON.stringify(person)).not.toMatch(
        /E-100|2020-02-29|Reviewed in May|B-77|Her sister|Badge|Emergency/,
      );
    }

    const manager = await read(scene.lead);
    expect(manager).toMatchObject({
      employeeNumber: "E-100",
      startedOn: "2020-02-29",
      weeklyHours: "35.00",
      privateNotes: null,
      can: { edit: false, planAbsence: true },
    });
    expect(JSON.stringify(manager)).not.toMatch(
      /Reviewed in May|B-77|Her sister/,
    );

    const self = await read(scene.mia);
    expect(self).toMatchObject({
      employeeNumber: "E-100",
      privateNotes: null,
      sees: { employment: true, privateNotes: false },
      can: { edit: false, editOwn: true },
    });
    expect(fieldValue(self, "Emergency contact")).toBe("Her sister");
    expect(JSON.stringify(self)).not.toMatch(/Reviewed in May|B-77|Badge/);

    const admin = await read(scene.admin);
    expect(admin).toMatchObject({
      privateNotes: "Reviewed in May",
      can: { edit: true },
    });
    expect(fieldValue(admin, "Badge code")).toBe("B-77");

    expect((await get(scene, scene.guest, "people")).status).toBe(404);
    expect(
      (await get(scene, scene.guest, `people/${scene.mia.id}`)).status,
    ).toBe(404);
    const { user: outsider } = await createWorkspaceMember({ role: "owner" });
    expect(
      (await get(scene, outsider as User, `people/${scene.mia.id}`)).status,
    ).toBe(403);
  });

  it("lists nobody's guarded fields, and finds nobody by them", async () => {
    const scene = await filledScene();
    const page = await ok(await get(scene, scene.noah, "people"));
    expect(page.people.map((person: Json) => person.name)).not.toContain(
      "Gus Guest",
    );
    expect(page.people).toHaveLength(6);
    expect(page.hasTeam).toBe(false);
    expect(JSON.stringify(page)).not.toMatch(/E-100|35\.00|Reviewed|B-77/);
    const found = async (as: User, q: string) =>
      (await ok(await get(scene, as, `people?q=${q}`))).people.length;
    expect(await found(scene.noah, "E-100")).toBe(0);
    expect(await found(scene.admin, "E-100")).toBe(1);
    expect(await found(scene.noah, "weld")).toBe(1);
    const team = await ok(await get(scene, scene.lead, "people?team=true"));
    expect(team).toMatchObject({ hasTeam: true });
    expect(team.people.map((person: Json) => person.id)).toEqual([
      scene.mia.id,
    ]);
    // Page by page, nobody twice and nobody left out.
    const seen: string[] = [];
    let cursor = "";
    do {
      const next = await ok(
        await get(scene, scene.noah, `people?limit=2${cursor}`),
      );
      seen.push(...next.people.map((person: Json) => person.id));
      cursor = next.nextCursor
        ? `&cursor=${encodeURIComponent(next.nextCursor)}`
        : "";
    } while (cursor);
    expect(seen).toEqual(page.people.map((person: Json) => person.id));
  });

  it("lets a person change their phone and open fields, nothing more", async () => {
    const scene = await filledScene();
    const { open, hidden, own } = scene.fields;
    const changed = await ok(
      await patch(scene, scene.mia, scene.mia, {
        phone: "555",
        fields: { [own]: "Her brother" },
      }),
    );
    expect(changed.phone).toBe("555");
    expect(fieldValue(changed, "Emergency contact")).toBe("Her brother");
    for (const body of [
      { title: "Boss" },
      { managerId: null },
      { weeklyHours: "10" },
      { privateNotes: "x" },
      { fields: { [open]: "XL" } },
      { fields: { [hidden]: "B-1" } },
      { phone: "556", employeeNumber: "E-1" },
    ]) {
      expect((await patch(scene, scene.mia, scene.mia, body)).status).toBe(403);
    }
    for (const other of [scene.noah, scene.lead, scene.viewer]) {
      const answer = await patch(scene, other, scene.mia, { phone: "1" });
      expect(answer.status).toBe(403);
    }
    const now = await ok(
      await get(scene, scene.admin, `people/${scene.mia.id}`),
    );
    expect(now).toMatchObject({ phone: "555", title: "Welder" });
    expect(fieldValue(now, "Badge code")).toBe("B-77");
  });

  it("keeps guarded values out of events, history and the audit log", async () => {
    const heard: unknown[] = [];
    for (const name of [
      "person.updated",
      "people.changed",
      "member_absence.created",
      "member_absence.updated",
    ]) {
      await subscribeToEvent<Json>(name, async (data) => {
        heard.push(data);
      });
    }
    const scene = await filledScene();
    const away = await ok(
      await send(scene, scene.admin, "POST", "absences", {
        userId: scene.mia.id,
        startsOn: "2026-05-04",
        endsOn: "2026-05-08",
        kind: "sick",
        note: "Operation on her knee",
      }),
    );
    await ok(
      await send(scene, scene.admin, "PATCH", `absences/${away.id}`, {
        kind: "other",
        endsOn: "2026-05-09",
      }),
    );
    await vi.waitFor(async () => {
      const actions = (await db.select().from(auditLogTable)).map(
        (row) => row.action,
      );
      expect(actions).toContain("person.updated");
      expect(actions).toContain("member_absence.updated");
    });
    expect(heard.length).toBeGreaterThanOrEqual(4);
    const stored = JSON.stringify([
      heard,
      await db.select().from(auditLogTable),
      await db.select().from(recordEventTable),
    ]);
    expect(stored).not.toMatch(
      /E-100|2020-02-29|35\.00|Reviewed in May|B-77|Her sister|sick|knee|"other"/,
    );
    expect(stored).toContain("Welder");
  });

  it("asks an API key for its scope, also for one's own page", async () => {
    const scene = await filledScene();
    vi.restoreAllMocks();
    const call = (key: { headers: Record<string, string> }, init: Json = {}) =>
      scene.app.request(`/api${scene.people}/people/${scene.mia.id}`, {
        ...init,
        headers: { ...key.headers, "Content-Type": "application/json" },
      });
    const reading = await createApiKey(scene.mia, { people: ["read"] });
    expect((await call(reading)).status).toBe(200);
    const change = { method: "PATCH", body: JSON.stringify({ phone: "1" }) };
    expect((await call(reading, change)).status).toBe(403);
    const tasks = await createApiKey(scene.mia, { task: ["read"] });
    expect((await call(tasks)).status).toBe(403);
    // A narrow key of an admin sees what its scope allows, not their role.
    const narrow = await createApiKey(scene.admin, { people: ["read"] });
    const person = await ok(await call(narrow));
    expect(person).toMatchObject({ privateNotes: null, employeeNumber: null });
    const absence = await scene.app.request(`/api${scene.people}/absences`, {
      method: "POST",
      headers: { ...tasks.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: scene.mia.id,
        startsOn: "2026-05-04",
        endsOn: "2026-05-04",
        kind: "vacation",
      }),
    });
    expect(absence.status).toBe(403);
  });
});

describe("profiles", () => {
  it("refuses loops of managers, also two at once", async () => {
    const scene = await hoursScene();
    const { admin, lead, mia, noah } = scene;
    const boss = (person: User, managerId: string | null) =>
      patch(scene, admin, person, { managerId });
    expect((await boss(mia, mia.id)).status).toBe(422);
    expect((await boss(lead, mia.id)).status).toBe(422);
    await ok(await boss(noah, mia.id));
    expect((await boss(lead, noah.id)).status).toBe(422);
    // The manager of a manager reads the same as the manager.
    const person = await ok(await get(scene, lead, `people/${noah.id}`));
    expect(person.sees.employment).toBe(true);
    await ok(await boss(noah, null));
    await ok(await boss(mia, null));
    const both = await Promise.all([boss(noah, mia.id), boss(mia, noah.id)]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 422]);
    expect((await boss(mia, scene.guest.id)).status).toBe(404);
  });

  it("checks what it is given", async () => {
    const scene = await hoursScene();
    const { admin, mia, noah } = scene;
    await ok(await patch(scene, admin, mia, { employeeNumber: "E-1" }));
    const bad = async (body: Json, status: number) =>
      expect((await patch(scene, admin, noah, body)).status).toBe(status);
    await bad({ employeeNumber: "e-1" }, 409);
    await bad({ weeklyHours: "0" }, 400);
    await bad({ weeklyHours: "169" }, 400);
    await bad({ startedOn: "2026-02-30" }, 400);
    await bad({ departmentId: "nope" }, 404);
    await bad({ shiftId: "nope" }, 404);
    await bad({ workCenterId: "nope" }, 404);
    await bad({ siteId: "nope" }, 404);
    await bad({ fields: { nope: "x" } }, 400);
    const other = await hoursScene();
    const [theirs] = await db
      .insert(departmentTable)
      .values({ workspaceId: other.workspaceId, name: "Theirs" })
      .returning();
    await bad({ departmentId: theirs?.id }, 404);
    // Nothing changed, nothing is written down.
    const count = async () => (await db.select().from(recordEventTable)).length;
    const before = await count();
    await ok(await patch(scene, admin, mia, { employeeNumber: "E-1" }));
    expect(await count()).toBe(before);
  });

  it("is closed while the app is off", async () => {
    const scene = await hoursScene();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, scene.workspaceId));
    for (const path of [
      "people",
      `people/${scene.mia.id}`,
      "departments",
      "shifts",
      "fields",
      "settings",
      "work-center-shifts",
      "absences?from=2026-05-01&to=2026-05-31",
      "skills",
      "skills/matrix",
    ]) {
      const response = await get(scene, scene.mia, path);
      expect(response.status, path).toBe(403);
      expect(await response.text()).toContain("APP_DISABLED");
    }
  });
});

describe("departments", () => {
  it("makes a small tree and never deletes one that is used", async () => {
    const scene = await hoursScene();
    const { admin, mia } = scene;
    const make = async (body: Json) =>
      (await ok(await send(scene, admin, "POST", "departments", body)))
        .id as string;
    const plant = await make({ name: "Plant", leadId: scene.lead.id });
    const shop = await make({ name: "Shop", parentId: plant });
    const change = (id: string, body: Json) =>
      send(scene, admin, "PATCH", `departments/${id}`, body);
    expect(
      (await send(scene, admin, "POST", "departments", { name: "plant" }))
        .status,
    ).toBe(409);
    expect((await change(plant, { parentId: shop })).status).toBe(422);
    expect((await change(plant, { parentId: plant })).status).toBe(422);
    expect((await change(plant, { leadId: scene.guest.id })).status).toBe(404);
    for (const as of [scene.mia, scene.viewer, scene.lead]) {
      expect(
        (await send(scene, as, "POST", "departments", { name: "X" })).status,
      ).toBe(403);
    }
    await ok(await patch(scene, admin, mia, { departmentId: shop }));
    const { departments } = await ok(await get(scene, mia, "departments"));
    expect(departments).toEqual([
      expect.objectContaining({
        name: "Plant",
        lead: expect.objectContaining({ id: scene.lead.id }),
        people: 0,
      }),
      expect.objectContaining({ name: "Shop", parentId: plant, people: 1 }),
    ]);
    // The department and the ones inside it.
    const inPlant = await ok(
      await get(scene, mia, `people?departmentId=${plant}`),
    );
    expect(inPlant.people.map((person: Json) => person.id)).toEqual([mia.id]);
    const drop = (id: string) =>
      send(scene, admin, "DELETE", `departments/${id}`);
    expect((await drop(shop)).status).toBe(409);
    expect((await drop(plant)).status).toBe(409);
    await ok(await patch(scene, admin, mia, { departmentId: null }));
    await ok(await drop(shop));
    await ok(await drop(plant));
  });

  it("approves through its people and its lead", async () => {
    const scene = await hoursScene();
    const { workspaceId, owner, admin, mia, lead } = scene;
    const { id } = await ok(
      await send(scene, admin, "POST", "departments", {
        name: "Quality",
        leadId: lead.id,
      }),
    );
    await ok(await patch(scene, admin, mia, { departmentId: id }));
    const policies = `/workspace/${workspaceId}/approval-policies`;
    const body = {
      recordType: "change_request",
      name: "Quality decides",
      approverDepartmentIds: [id],
      requiredCount: 1,
    };
    const create = await scene.request(owner, "POST", policies, {
      ...body,
      approverDepartmentIds: ["nope"],
    });
    expect(create.status).toBe(400);
    const policy = await ok(await scene.request(owner, "POST", policies, body));
    expect(policy.approverDepartments).toEqual([{ id, name: "Quality" }]);
    const asked = await requiredApprovalsFor(db, {
      workspaceId,
      recordType: "change_request",
    });
    expect(asked?.approverIds).toEqual([lead.id, mia.id]);
    const gone = await send(scene, admin, "DELETE", `departments/${id}`);
    expect(gone.status).toBe(409);
    // A policy keeps its approvers while the app is off.
    await db.update(workspaceAppTable).set({ enabled: false });
    expect(
      (
        await requiredApprovalsFor(db, {
          workspaceId,
          recordType: "change_request",
        })
      )?.approverIds,
    ).toEqual([lead.id, mia.id]);
    expect(await db.select().from(approvalPolicyTable)).toHaveLength(1);
  });
});

describe("custom fields", () => {
  it("keeps the type and the options people have", async () => {
    const scene = await hoursScene();
    const { admin, mia } = scene;
    const { id } = await ok(
      await send(scene, admin, "POST", "fields", {
        label: "Size",
        type: "select",
        options: ["S", "M", "M"],
      }),
    );
    const change = (body: Json) =>
      send(scene, admin, "PATCH", `fields/${id}`, body);
    await ok(await change({ options: ["S", "M", "L"] }));
    await ok(await patch(scene, admin, mia, { fields: { [id]: "m" } }));
    expect(
      (await patch(scene, admin, mia, { fields: { [id]: "XXL" } })).status,
    ).toBe(400);
    expect((await change({ type: "number" })).status).toBe(422);
    expect((await change({ options: ["S"] })).status).toBe(422);
    await ok(await change({ options: ["M"], isPrivate: true }));
    expect((await ok(await get(scene, mia, "fields"))).fields).toEqual([]);
    expect(
      (await ok(await get(scene, admin, "fields"))).fields[0],
    ).toMatchObject({ label: "Size", options: ["M"], isPrivate: true });
    expect((await send(scene, mia, "DELETE", `fields/${id}`)).status).toBe(403);
    await ok(await send(scene, admin, "DELETE", `fields/${id}`));
    const [profile] = await db
      .select()
      .from(memberProfileTable)
      .where(eq(memberProfileTable.userId, mia.id));
    expect(profile?.fields).toEqual({});
  });
});

describe("shifts", () => {
  it("runs across midnight, and belongs to one site or to all", async () => {
    const scene = await hoursScene();
    const { admin, workspaceId } = scene;
    const make = (body: Json) =>
      send(scene, admin, "POST", "shifts", {
        days: [1, 2, 3, 4, 5],
        ...body,
      });
    const { id } = await ok(
      await make({
        name: "Night",
        startTime: "22:00",
        endTime: "06:00",
        breakMinutes: 30,
      }),
    );
    const { shifts } = await ok(await get(scene, scene.mia, "shifts"));
    expect(shifts[0]).toMatchObject({ name: "Night", workMinutes: 450 });
    expect(
      (await make({ name: "night", startTime: "08:00", endTime: "16:00" }))
        .status,
    ).toBe(409);
    expect(
      (
        await make({
          name: "Short",
          startTime: "08:00",
          endTime: "08:30",
          breakMinutes: 30,
        })
      ).status,
    ).toBe(422);
    expect(
      (await make({ name: "Odd", startTime: "25:00", endTime: "08:30" }))
        .status,
    ).toBe(400);
    const [center] = await db
      .insert(workCenterTable)
      .values({ workspaceId, name: "Saw" })
      .returning();
    const shiftsOf = (as: User, shiftIds: string[]) =>
      send(scene, as, "PUT", `work-center-shifts/${center?.id}`, { shiftIds });
    expect((await shiftsOf(scene.mia, [id])).status).toBe(403);
    const set = await ok(await shiftsOf(admin, [id, id]));
    expect(set.workCenters[0]).toMatchObject({ name: "Saw", shiftIds: [id] });
    const drop = () => send(scene, admin, "DELETE", `shifts/${id}`);
    expect((await drop()).status).toBe(409);
    await ok(await shiftsOf(admin, []));
    await ok(await drop());
    expect(await db.select().from(shiftTable)).toHaveLength(0);
  });
});

describe("days away", () => {
  const MAY = "absences?from=2026-05-01&to=2026-05-31";
  const away = (
    scene: HoursScene,
    as: User,
    person: User,
    startsOn: string,
    endsOn = startsOn,
    more: Json = {},
  ) =>
    send(scene, as, "POST", "absences", {
      userId: person.id,
      startsOn,
      endsOn,
      kind: "sick",
      note: "Flu",
      ...more,
    });

  it("shows who and when to everyone, and why to three", async () => {
    const scene = await hoursScene();
    const { mia, lead, admin, noah, viewer } = scene;
    const made = await ok(
      await away(scene, mia, mia, "2026-05-04", "2026-05-06"),
    );
    expect(made).toMatchObject({ kind: "sick", note: "Flu", editable: true });
    for (const as of [mia, lead, admin]) {
      const { absences } = await ok(await get(scene, as, MAY));
      expect(absences[0]).toMatchObject({ kind: "sick", note: "Flu" });
    }
    for (const as of [noah, viewer]) {
      const page = await ok(await get(scene, as, MAY));
      expect(page.absences[0]).toMatchObject({
        person: { name: "Mia Maker" },
        startsOn: "2026-05-04",
        endsOn: "2026-05-06",
        kind: null,
        note: null,
        editable: false,
      });
      expect(JSON.stringify(page)).not.toMatch(/sick|Flu/);
    }
    expect((await get(scene, scene.guest, MAY)).status).toBe(404);
    expect(
      await absencesBetween(db, {
        workspaceId: scene.workspaceId,
        from: "2026-05-06",
        to: "2026-05-20",
      }),
    ).toEqual([
      { userId: mia.id, from: "2026-05-04", to: "2026-05-06", hours: null },
    ]);
  });

  it("is written by the person, their manager or the people office", async () => {
    const scene = await hoursScene();
    const { mia, lead, admin, noah, viewer } = scene;
    expect((await away(scene, noah, mia, "2026-05-04")).status).toBe(403);
    expect((await away(scene, lead, noah, "2026-05-04")).status).toBe(403);
    const { id } = await ok(await away(scene, lead, mia, "2026-05-04"));
    await ok(await away(scene, viewer, viewer, "2026-05-04"));
    await ok(await away(scene, admin, noah, "2026-05-04", "2026-05-05"));
    for (const method of ["PATCH", "DELETE"]) {
      const answer = await send(scene, noah, method, `absences/${id}`, {});
      expect(answer.status).toBe(403);
    }
    const other = await hoursScene();
    expect(
      (await send(other, other.owner, "PATCH", `absences/${id}`, {})).status,
    ).toBe(404);
    await ok(await send(scene, mia, "DELETE", `absences/${id}`));
    expect(
      await db
        .select()
        .from(memberAbsenceTable)
        .where(eq(memberAbsenceTable.userId, mia.id)),
    ).toHaveLength(0);
  });

  it("never lets two overlap, and checks the dates", async () => {
    const scene = await hoursScene();
    const { mia } = scene;
    const both = await Promise.all([
      away(scene, mia, mia, "2026-05-04", "2026-05-08"),
      away(scene, mia, mia, "2026-05-06", "2026-05-12"),
    ]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(
      (await away(scene, mia, mia, "2026-05-20", "2026-05-19")).status,
    ).toBe(400);
    expect(
      (await away(scene, mia, mia, "2026-06-01", "2027-07-01")).status,
    ).toBe(400);
    expect(
      (await away(scene, mia, mia, "2026-06-01", undefined, { hours: "25" }))
        .status,
    ).toBe(400);
    const half = await ok(
      await away(scene, mia, mia, "2026-06-01", undefined, { hours: "4" }),
    );
    expect(half.hours).toBe(4);
    // The same one can be moved onto its own days.
    await ok(
      await send(scene, mia, "PATCH", `absences/${half.id}`, {
        endsOn: "2026-06-02",
        hours: null,
      }),
    );
    expect(
      (await get(scene, mia, "absences?from=2026-01-01&to=2028-01-01")).status,
    ).toBe(400);
  });
});

describe("people data as a file", () => {
  const importCsv = (
    scene: HoursScene,
    as: User,
    csv: string,
    dryRun = false,
  ) => send(scene, as, "POST", "people/import", { csv, dryRun });

  it("imports by email, whole file or nothing", async () => {
    const scene = await hoursScene();
    const { admin, mia, noah, lead, workspaceId } = scene;
    await db.insert(departmentTable).values({ workspaceId, name: "Assembly" });
    const { id: size } = await ok(
      await send(scene, admin, "POST", "fields", {
        label: "Title",
        type: "number",
      }),
    );
    const head =
      "Email,Title,Department,Manager,Weekly hours,Started on,Employee number,Field title";
    const broken = await ok(
      await importCsv(
        scene,
        admin,
        [
          head,
          `${mia.email},Welder,Assembly,${lead.email},38.5,2024-01-08,7,12`,
          "stranger@example.test,,,,,,,",
          `${noah.email},,Nowhere,,900,8 Jan,7,many`,
        ].join("\n"),
      ),
    );
    expect(broken.committed).toBe(false);
    expect(
      broken.problems.map((problem: Json) => [problem.row, problem.column]),
    ).toEqual([
      [3, "email"],
      [4, "employee_number"],
      [4, "department"],
      [4, "weekly_hours"],
      [4, "started_on"],
      [4, "field Title"],
    ]);
    expect(
      (await ok(await get(scene, admin, `people/${mia.id}`))).title,
    ).toBeNull();

    const good = `${head}\n${mia.email},Welder,assembly,${lead.email},38.5,2024-01-08,7,12`;
    const dry = await ok(await importCsv(scene, admin, good, true));
    expect(dry).toMatchObject({ committed: false, update: 1 });
    const done = await ok(await importCsv(scene, admin, good));
    expect(done).toMatchObject({ committed: true, updated: 1, created: 0 });
    const person = await ok(await get(scene, admin, `people/${mia.id}`));
    expect(person).toMatchObject({
      title: "Welder",
      department: { name: "Assembly" },
      weeklyHours: "38.50",
      employeeNumber: "7",
    });
    expect(person.fields).toEqual([
      expect.objectContaining({ id: size, value: 12 }),
    ]);

    // What was exported imports back unchanged.
    const file = await get(scene, admin, "people/export");
    const text = await file.text();
    expect(text).toContain("Welder");
    expect(await ok(await importCsv(scene, admin, text))).toMatchObject({
      committed: true,
      updated: 0,
      problems: [],
    });
    for (const as of [mia, lead, scene.viewer]) {
      expect((await get(scene, as, "people/export")).status).toBe(403);
      expect((await importCsv(scene, as, good)).status).toBe(403);
    }
  });

  it("leaves private notes out of the export", async () => {
    const scene = await filledScene();
    const text = await (await get(scene, scene.admin, "people/export")).text();
    expect(text).toContain("B-77");
    expect(text).not.toContain("Reviewed in May");
  });

  it("judges managers as the file leaves them", async () => {
    const scene = await hoursScene();
    const { admin, mia, lead, noah } = scene;
    const rows = (pairs: [User, User][]) =>
      [
        "email,manager_email",
        ...pairs.map(([person, boss]) => `${person.email},${boss.email}`),
      ].join("\n");
    // Lee leads Mia now; the file turns that round.
    await ok(
      await importCsv(
        scene,
        admin,
        rows([
          [lead, mia],
          [mia, noah],
        ]),
      ),
    );
    const loop = rows([
      [noah, lead],
      [lead, mia],
    ]);
    const dry = await ok(await importCsv(scene, admin, loop, true));
    expect(dry.problems[0]).toMatchObject({ column: "manager_email" });
    expect(await ok(await importCsv(scene, admin, loop))).toMatchObject({
      committed: false,
      problems: [expect.objectContaining({ code: "manager_loop" })],
    });
    const [profile] = await db
      .select()
      .from(memberProfileTable)
      .where(
        and(
          eq(memberProfileTable.userId, lead.id),
          eq(memberProfileTable.workspaceId, scene.workspaceId),
        ),
      );
    expect(profile?.managerId).toBe(mia.id);
  });
});
