import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  itemMethodOperationTable,
  memberProfileTable,
  memberSkillTable,
  notificationTable,
  peopleSettingsTable,
  processTable,
  recordAttachmentTable,
  recordEventTable,
  skillPassTable,
  skillTable,
  timeEntryTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderStepTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { tellAboutExpiringSkills } from "../../apps/api/src/skill/notices";
import { createApiKey } from "./helpers/api-keys";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import { hoursScene } from "./helpers/people-hours";
import {
  floorScene,
  type Json,
  ok,
  refused,
  type User,
} from "./helpers/production-floor";

// Who can do which work: giving and renewing skills, the certificate that
// three kinds of people may see, and the check at every way to start work.

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetTestDatabase();
});

const day = (offset = 0) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

type Scene = {
  workspaceId: string;
  request: (
    as: User,
    method: string,
    path: string,
    body?: Json,
  ) => Promise<Response>;
};
const send = (
  scene: Scene,
  as: User,
  method: string,
  path: string,
  body?: Json,
) => scene.request(as, method, `/people/${scene.workspaceId}/${path}`, body);

const makeSkill = async (scene: Scene, as: User, body: Json) =>
  (await ok(await send(scene, as, "POST", "skills", body))).id as string;
const give = (
  scene: Scene,
  as: User,
  skillId: string,
  people: User[],
  body: Json = {},
) =>
  send(scene, as, "POST", `skills/${skillId}/people`, {
    userIds: people.map(({ id }) => id),
    trainedOn: day(),
    ...body,
  });

describe("skills and who has them", () => {
  it("gives, renews and takes away", async () => {
    const scene = await hoursScene();
    const { admin, mia, noah } = scene;
    const weld = await makeSkill(scene, admin, {
      name: "Welding",
      validDays: 365,
    });
    expect(
      (await send(scene, admin, "POST", "skills", { name: "welding" })).status,
    ).toBe(409);
    expect(
      await ok(
        await give(scene, admin, weld, [mia, noah, mia], {
          trainedOn: day(-100),
        }),
      ),
    ).toEqual({ given: 2, renewed: 0 });
    const row = async () =>
      (
        await db
          .select()
          .from(memberSkillTable)
          .where(eq(memberSkillTable.userId, mia.id))
      )[0];
    expect(await row()).toMatchObject({
      level: 2,
      trainedOn: day(-100),
      heldSince: day(-100),
      expiresOn: day(265),
    });
    // Renewed in time: held without a gap. The same again changes nothing.
    await db.update(memberSkillTable).set({ noticeOn: day(-1) });
    expect(
      await ok(await give(scene, admin, weld, [mia], { level: 3 })),
    ).toEqual({ given: 0, renewed: 1 });
    expect(await row()).toMatchObject({
      level: 3,
      trainedOn: day(),
      heldSince: day(-100),
      expiresOn: day(365),
      noticeOn: null,
    });
    expect(await ok(await give(scene, admin, weld, [mia]))).toEqual({
      given: 0,
      renewed: 0,
    });
    for (const body of [
      { trainedOn: day(1) },
      { expiresOn: day(-1) },
      { level: 4 },
      { trainedOn: "soon" },
    ]) {
      expect((await give(scene, admin, weld, [mia], body)).status).toBe(400);
    }
    expect((await give(scene, admin, weld, [scene.guest])).status).toBe(404);
    expect((await give(scene, admin, "nope", [mia])).status).toBe(404);
    for (const as of [mia, scene.lead, scene.viewer]) {
      expect((await give(scene, as, weld, [mia])).status).toBe(403);
    }
    expect((await send(scene, admin, "DELETE", `skills/${weld}`)).status).toBe(
      409,
    );
    const take = (person: User) =>
      send(scene, admin, "DELETE", `skills/${weld}/people/${person.id}`);
    await ok(await take(mia));
    expect((await take(mia)).status).toBe(404);
    await ok(await take(noah));
    await ok(await send(scene, admin, "DELETE", `skills/${weld}`));
    expect(await db.select().from(skillTable)).toHaveLength(0);
  });

  it("starts a new stretch when the old certificate had run out", async () => {
    const scene = await hoursScene();
    const { admin, mia } = scene;
    const weld = await makeSkill(scene, admin, { name: "Welding" });
    await ok(
      await give(scene, admin, weld, [mia], {
        trainedOn: day(-100),
        expiresOn: day(-50),
      }),
    );
    await ok(await give(scene, admin, weld, [mia], { trainedOn: day(-10) }));
    const [row] = await db.select().from(memberSkillTable);
    expect(row).toMatchObject({ heldSince: day(-10), expiresOn: null });
  });

  it("shows the note and the certificate to three kinds of people", async () => {
    const scene = await hoursScene();
    const { admin, mia, lead, noah, viewer } = scene;
    const weld = await makeSkill(scene, admin, { name: "Welding" });
    await ok(
      await give(scene, admin, weld, [mia], { note: "Passed on try two" }),
    );
    const [held] = await db.select().from(memberSkillTable);
    await db.insert(recordAttachmentTable).values({
      workspaceId: scene.workspaceId,
      recordType: "member_skill",
      recordId: held?.id ?? "",
      fileName: "certificate.pdf",
      mimeType: "application/pdf",
      size: 10,
      objectKey: "people/certificate.pdf",
      createdBy: admin.id,
    });
    const files = (as: User) =>
      scene.request(
        as,
        "GET",
        `/workspace/${scene.workspaceId}/records/member_skill/${held?.id}/files`,
      );
    for (const as of [mia, lead, admin]) {
      for (const path of [`skills/${weld}/people`, `people/${mia.id}/skills`]) {
        const page = await ok(await send(scene, as, "GET", path));
        expect(page.held[0]).toMatchObject({
          seesProof: true,
          note: "Passed on try two",
          files: 1,
        });
      }
      expect((await files(as)).status).toBe(200);
    }
    for (const as of [noah, viewer]) {
      for (const path of [
        `skills/${weld}/people`,
        `people/${mia.id}/skills`,
        "skills/matrix",
        "skills/export",
        "skills",
      ]) {
        const answer = await send(scene, as, "GET", path);
        expect(answer.status, path).toBe(200);
        expect(await answer.text()).not.toMatch(/try two|certificate/);
      }
      const page = await ok(
        await send(scene, as, "GET", `skills/${weld}/people`),
      );
      expect(page.held[0]).toMatchObject({
        person: { name: "Mia Maker" },
        level: 2,
        seesProof: false,
        note: null,
        files: null,
      });
      expect((await files(as)).status).toBe(404);
    }
    // A key without skill:update doesn't borrow its owner's role.
    vi.restoreAllMocks();
    const key = await createApiKey(admin, { skill: ["read"] });
    const answer = await scene.app.request(
      `/api/workspace/${scene.workspaceId}/records/member_skill/${held?.id}/files`,
      { headers: key.headers },
    );
    expect(answer.status).toBe(404);
    const stored = JSON.stringify([
      await db.select().from(recordEventTable),
      await db.select().from(auditLogTable),
    ]);
    expect(stored).not.toContain("try two");
  });

  it("asks for skills at a work center or for an item", async () => {
    const scene = await hoursScene();
    const { admin, mia } = scene;
    const weld = await makeSkill(scene, admin, { name: "Welding" });
    const [center] = await db
      .insert(workCenterTable)
      .values({ workspaceId: scene.workspaceId, name: "Robot cell" })
      .returning();
    const path = `skills/${weld}/requirements`;
    const ask = (as: User, body: Json) => send(scene, as, "PUT", path, body);
    expect((await ask(admin, {})).status).toBe(400);
    expect(
      (await ask(admin, { workCenterId: center?.id, itemId: "x" })).status,
    ).toBe(400);
    expect((await ask(admin, { workCenterId: "nope" })).status).toBe(404);
    expect((await ask(mia, { workCenterId: center?.id })).status).toBe(403);
    await Promise.all([
      ask(admin, { workCenterId: center?.id }),
      ask(admin, { workCenterId: center?.id }),
    ]);
    const skill = await ok(
      await ask(admin, {
        workCenterId: center?.id,
        minLevel: 3,
        policy: "warn",
      }),
    );
    expect(skill.requirements).toEqual([
      expect.objectContaining({
        minLevel: 3,
        policy: "warn",
        workCenter: { id: center?.id, name: "Robot cell" },
      }),
    ]);
    const gone = `${path}/${skill.requirements[0].id}`;
    await ok(await send(scene, admin, "DELETE", gone));
    expect((await send(scene, admin, "DELETE", gone)).status).toBe(404);
  });

  it("imports and exports, whole file or nothing", async () => {
    const scene = await hoursScene();
    const { admin, mia, noah } = scene;
    await makeSkill(scene, admin, { name: "Welding", validDays: 365 });
    await makeSkill(scene, admin, { name: "Forklift" });
    const load = (as: User, csv: string, dryRun = false) =>
      send(scene, as, "POST", "skills/import", { csv, dryRun });
    const broken = await ok(
      await load(
        admin,
        [
          "Email,Skill,Level,Trained on,Expires on",
          `${mia.email},Juggling,2,2026-01-05,`,
          `${noah.email},Welding,9,${day(3)},`,
          "nobody@example.test,Welding,,2026-01-05,2026-01-04",
        ].join("\n"),
      ),
    );
    expect(broken.committed).toBe(false);
    expect(
      broken.problems.map((problem: Json) => [problem.row, problem.column]),
    ).toEqual([
      [2, "skill"],
      [3, "level"],
      [3, "trained_on"],
      [4, "email"],
      [4, "expires_on"],
    ]);
    const csv = [
      "email,skill,level,trained_on,expires_on,note",
      `${mia.email},welding,3,${day(-10)},,Good`,
      `${noah.email},Forklift,,${day(-10)},${day(20)},`,
    ].join("\n");
    expect((await load(mia, csv)).status).toBe(403);
    expect(await ok(await load(admin, csv, true))).toMatchObject({
      committed: false,
      create: 2,
    });
    expect(await ok(await load(admin, csv))).toMatchObject({ created: 2 });
    const text = await (
      await send(scene, admin, "GET", "skills/export")
    ).text();
    expect(text).toContain(day(355));
    expect(await ok(await load(admin, text))).toMatchObject({
      committed: true,
      created: 0,
      updated: 0,
    });
    const matrix = await ok(
      await send(scene, scene.viewer, "GET", "skills/matrix"),
    );
    expect(matrix.skills.map((skill: Json) => skill.name)).toEqual([
      "Forklift",
      "Welding",
    ]);
    expect(
      matrix.people.find((person: Json) => person.id === noah.id).skills,
    ).toEqual([expect.objectContaining({ level: 2, state: "expiring" })]);
  });
});

describe("skills that run out", () => {
  it("are told about once: the person, their manager, else the keepers", async () => {
    const scene = await hoursScene();
    const { workspaceId, admin, owner, mia, lead, noah } = scene;
    const weld = await makeSkill(scene, admin, { name: "Welding" });
    const lift = await makeSkill(scene, admin, { name: "Forklift" });
    await ok(await give(scene, admin, weld, [mia], { expiresOn: day(10) }));
    await ok(await give(scene, admin, lift, [mia], { expiresOn: day(12) }));
    await ok(await give(scene, admin, lift, [noah], { expiresOn: day(5) }));
    const heard: Json[] = [];
    await subscribeToEvent<Json>("member_skill.expiring", async (data) => {
      heard.push(data);
    });
    const noon = new Date(`${day()}T12:00:00Z`);
    expect(
      await tellAboutExpiringSkills(new Date(`${day()}T03:00:00Z`)),
    ).toMatchObject({ skills: 0 });
    expect(await tellAboutExpiringSkills(noon)).toMatchObject({
      degraded: false,
      skills: 3,
    });
    expect(heard).toHaveLength(3);
    const letters = (await db.select().from(notificationTable)).filter(
      (row) => row.type === "skills_expiring",
    );
    const of = (person: User) =>
      letters.filter((row) => row.userId === person.id);
    expect(of(mia)[0]?.eventData).toMatchObject({ count: 2, own: true });
    expect(of(lead)[0]?.eventData).toMatchObject({
      count: 2,
      own: false,
      personName: "Mia Maker",
    });
    expect(of(noah)[0]?.eventData).toMatchObject({ count: 1 });
    // Noah has no manager, so whoever keeps the skills hears of him.
    for (const keeper of [admin, owner]) {
      expect(of(keeper)[0]?.eventData).toMatchObject({
        count: 1,
        personName: "Noah Nobody",
      });
    }
    expect(letters).toHaveLength(5);
    expect(await tellAboutExpiringSkills(noon)).toMatchObject({ skills: 0 });
    // A renewal makes it new again, once it is near.
    await ok(await give(scene, admin, weld, [mia], { expiresOn: day(11) }));
    expect(await tellAboutExpiringSkills(noon)).toMatchObject({ skills: 1 });
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, workspaceId));
    await db.update(memberSkillTable).set({ noticeOn: null });
    expect(await tellAboutExpiringSkills(noon)).toMatchObject({ skills: 0 });
  });
});

/** The floor with the People app on, a welding process and a supervisor. */
async function gateScene() {
  const scene = await floorScene();
  const { workspaceId, owner } = scene;
  await db
    .insert(workspaceAppTable)
    .values({
      workspaceId,
      appKey: "people",
      enabled: true,
      enabledBy: owner.id,
    })
    .onConflictDoUpdate({
      target: [workspaceAppTable.workspaceId, workspaceAppTable.appKey],
      set: { enabled: true },
    });
  const ben = await addPerson(workspaceId, "Ben");
  const [process] = await db
    .insert(processTable)
    .values({ workspaceId, name: "Sawing", requiresSkill: true })
    .returning();
  await db
    .update(workOrderOperationTable)
    .set({ processId: process?.id })
    .where(eq(workOrderOperationTable.name, "Cut"));
  return { ...scene, ben, processId: process?.id ?? "" };
}

describe("the skill check on the floor", () => {
  it("refuses every way to start, and passes once the skill is there", async () => {
    const scene = await gateScene();
    const { owner, ben, first, processId } = scene;
    const start = () => scene.act(ben, first.cut, "start");
    const codes = async (response: Response) => {
      const { status, codes: list } = await refused(response);
      return [status, ...list];
    };
    expect(await codes(await start())).toEqual([422, "skill_not_set_up"]);
    const saw = await makeSkill(scene, owner, { name: "Sawing", processId });
    expect(await codes(await start())).toEqual([422, "skill_missing"]);
    expect(await codes(await scene.good(ben, first.cut, "1"))).toEqual([
      422,
      "skill_missing",
    ]);
    const [step] = await db
      .insert(workOrderStepTable)
      .values({
        workspaceId: scene.workspaceId,
        operationId: first.cut,
        kind: "pass_fail",
        label: "Burr free",
        required: false,
      })
      .returning();
    const answer = () =>
      scene.act(ben, first.cut, `steps/${step?.id}/answers`, { value: true });
    expect((await answer()).status).toBe(422);
    // The floor says so before anyone presses start.
    const page = await scene.open(ben, first.cut);
    expect(JSON.stringify(page)).toContain("skill_missing");

    await ok(await give(scene, owner, saw, [ben], { level: 1 }));
    expect(await codes(await start())).toEqual([422, "skill_level"]);
    await ok(
      await give(scene, owner, saw, [ben], {
        level: 2,
        trainedOn: day(-20),
        expiresOn: day(-2),
      }),
    );
    expect(await codes(await start())).toEqual([422, "skill_expired"]);
    await ok(await give(scene, owner, saw, [ben], { level: 2 }));
    await ok(await start());
    await ok(await scene.good(ben, first.cut, "1"));
    await ok(await answer());
    // Pausing and finishing are never refused for a skill.
    await db.delete(memberSkillTable);
    await ok(await scene.act(ben, first.cut, "pause"));
    // Turned off, the skill asks for nothing from the operation's own part.
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "people"));
    await ok(await scene.good(ben, first.cut, "1"));
  });

  it("only warns where the process says so", async () => {
    const scene = await gateScene();
    const { owner, ben, first, processId } = scene;
    await db.update(processTable).set({ skillPolicy: "warn" });
    await makeSkill(scene, owner, { name: "Sawing", processId });
    const warned = await refused(await scene.act(ben, first.cut, "start"));
    expect(warned).toMatchObject({ status: 409, codes: ["skill_missing"] });
    await ok(
      await scene.act(ben, first.cut, "start", {
        acknowledgedWarnings: ["skill_missing"],
      }),
    );
    // Accepted once a shift: the pieces and the next start don't ask again.
    await ok(await scene.good(ben, first.cut, "1"));
    await ok(await scene.act(ben, first.cut, "pause"));
    await ok(await scene.act(ben, first.cut, "start"));
    await db
      .update(timeEntryTable)
      .set({ startTime: sql`${timeEntryTable.startTime} - interval '2 days'` });
    await db
      .update(workOrderQuantityTable)
      .set({ recordedAt: sql`now() - interval '2 days'` });
    expect(
      (
        await refused(
          await scene.act(ben, first.cut, "start", { kind: "setup" }),
        )
      ).codes,
    ).toEqual(["skill_missing"]);
  });

  it("asks for what the work center, the item and the operation need", async () => {
    const scene = await gateScene();
    const { owner, ben, first, saw: center, itemId } = scene;
    await db.update(processTable).set({ requiresSkill: false });
    const names = ["Laser safety", "Brackets", "Cutting"];
    const [safety, brackets, cutting] = await Promise.all(
      names.map((name) => makeSkill(scene, owner, { name })),
    );
    const ask = (skillId: string | undefined, body: Json) =>
      send(scene, owner, "PUT", `skills/${skillId}/requirements`, body);
    await ok(await ask(safety, { workCenterId: center }));
    await ok(await ask(brackets, { itemId }));
    await ok(
      await scene.request(
        owner,
        "PATCH",
        `/production/${scene.workspaceId}/operations/${first.cut}`,
        { skillId: cutting },
      ),
    );
    const needs = await ok(
      await send(scene, owner, "GET", `operations/${first.cut}/skills`),
    );
    expect(needs.needs.map((need: Json) => need.from).sort()).toEqual([
      "item",
      "operation",
      "work_center",
    ]);
    expect(needs.qualifiedUserIds).toEqual([]);
    const { codes } = await refused(await scene.act(ben, first.cut, "start"));
    expect(codes).toEqual(["skill_missing", "skill_missing", "skill_missing"]);
    for (const skillId of [safety, brackets, cutting]) {
      await ok(await give(scene, owner, skillId ?? "", [ben]));
    }
    await ok(await scene.act(ben, first.cut, "start"));
    // A skill that is turned off asks for nothing.
    await ok(
      await send(scene, owner, "PATCH", `skills/${safety}`, { active: false }),
    );
    expect(
      (
        await ok(
          await send(scene, owner, "GET", `operations/${first.cut}/skills`),
        )
      ).needs,
    ).toHaveLength(2);
  });

  it("copies the skill of a routing operation onto the order", async () => {
    const scene = await gateScene();
    const { owner, methodId } = scene;
    const skillId = await makeSkill(scene, owner, { name: "Cutting" });
    const [cut] = await db
      .select()
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.methodId, methodId));
    await db
      .update(itemMethodOperationTable)
      .set({ skillId })
      .where(eq(itemMethodOperationTable.id, cut?.id ?? ""));
    const order = await scene.order();
    const detail = await ok(
      await scene.request(owner, "GET", `${scene.orders}/${order.id}`),
    );
    expect(
      detail.operations.map((operation: Json) => operation.skill),
    ).toContainEqual({ id: skillId, name: "Cutting" });
  });

  it("lets one person through on one operation, with a reason", async () => {
    const scene = await gateScene();
    const { owner, ben, first, processId } = scene;
    await makeSkill(scene, owner, { name: "Sawing", processId });
    const passes = `operations/${first.cut}/skill-passes`;
    const pass = (as: User, body: Json) =>
      send(scene, as, "POST", passes, body);
    expect(
      (await pass(ben, { userId: ben.id, reason: "I can do it" })).status,
    ).toBe(403);
    expect((await pass(owner, { userId: ben.id, reason: " " })).status).toBe(
      400,
    );
    const given = await ok(
      await pass(owner, { userId: ben.id, reason: "Anna stands beside him" }),
    );
    expect(given.passes).toEqual([
      expect.objectContaining({ reason: "Anna stands beside him" }),
    ]);
    await ok(await scene.act(ben, first.cut, "start"));
    // Another operation of the same process, and another person, still wait.
    await db
      .update(workOrderOperationTable)
      .set({ processId })
      .where(eq(workOrderOperationTable.id, first.weld));
    const cara = await addPerson(scene.workspaceId, "Cara");
    expect((await scene.act(cara, first.cut, "start")).status).toBe(422);
    const seen = await ok(
      await send(scene, cara, "GET", `operations/${first.cut}/skills`),
    );
    expect(seen.passes[0]).toMatchObject({ reason: null });
    const history = JSON.stringify(await db.select().from(recordEventTable));
    expect(history).toContain("skill_pass_granted");
    expect(history).not.toContain("Anna stands");
    await ok(await send(scene, owner, "DELETE", `${passes}/${ben.id}`));
    expect(await db.select().from(skillPassTable)).toHaveLength(0);
    expect((await scene.good(ben, first.cut, "1")).status).toBe(422);
  });

  it("judges offline work on the day it was done", async () => {
    const scene = await gateScene();
    const { owner, ben, first, processId } = scene;
    const saw = await makeSkill(scene, owner, { name: "Sawing", processId });
    const yesterday = new Date(Date.now() - 23 * 3_600_000);
    const worked = yesterday.toISOString();
    // Trained today: not yet qualified when the work was done.
    await ok(await give(scene, owner, saw, [ben], { trainedOn: day() }));
    if (worked.slice(0, 10) !== day()) {
      const early = await refused(
        await scene.act(ben, first.cut, "start", { occurredAt: worked }),
      );
      expect(early.codes).toEqual(["skill_missing"]);
    }
    // Ran out yesterday, still valid then; renewed today, held since before.
    await ok(
      await give(scene, owner, saw, [ben], {
        trainedOn: day(-30),
        expiresOn: worked.slice(0, 10),
      }),
    );
    await ok(await scene.act(ben, first.cut, "start", { occurredAt: worked }));
    await ok(await give(scene, owner, saw, [ben], { trainedOn: day() }));
    await ok(await scene.good(ben, first.cut, "1", { occurredAt: worked }));
  });

  it("does not stop a supervisor from closing the books on an order", async () => {
    const scene = await gateScene();
    const { owner, first, processId } = scene;
    await makeSkill(scene, owner, { name: "Sawing", processId });
    const done = await scene.request(
      owner,
      "POST",
      `${scene.orders}/${first.id}/complete`,
      {
        acknowledgedWarnings: ["material_short", "operations_open"],
        quantity: "10",
      },
    );
    const text = await done.text();
    expect(text).not.toContain("skill_missing");
  });
});

describe("tied to people", () => {
  it("keeps the settings and profiles of others untouched", async () => {
    const scene = await hoursScene();
    const other = await hoursScene();
    const weld = await makeSkill(other, other.admin, { name: "Welding" });
    for (const [method, path, body] of [
      ["GET", `skills/${weld}`, undefined],
      ["PATCH", `skills/${weld}`, { name: "Mine" }],
      ["DELETE", `skills/${weld}`, undefined],
      ["GET", `skills/${weld}/people`, undefined],
    ] as const) {
      expect(
        (await send(scene, scene.admin, method, path, body)).status,
        path,
      ).toBe(404);
    }
    const settings = await ok(
      await send(scene, scene.admin, "PATCH", "settings", {
        skillNoticeDays: 60,
        weeklyHours: "38.5",
      }),
    );
    expect(settings).toMatchObject({
      skillNoticeDays: 60,
      weeklyHours: "38.50",
    });
    expect(
      (await send(scene, scene.mia, "PATCH", "settings", { attendance: false }))
        .status,
    ).toBe(403);
    const rows = await db.select().from(peopleSettingsTable);
    expect(
      rows.find((row) => row.workspaceId === other.workspaceId)
        ?.skillNoticeDays,
    ).toBe(30);
    expect(await db.select().from(memberProfileTable)).toHaveLength(2);
  });
});
