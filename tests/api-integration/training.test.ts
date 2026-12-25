import { and, eq, like } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  controlledDocumentRevisionTable,
  controlledDocumentTable,
  departmentTable,
  memberProfileTable,
  memberSkillTable,
  notificationTable,
  pageTable,
  projectMemberTable,
  projectTable,
  skillTable,
  trainingAssignmentTable,
  trainingCompletionTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { tellAboutTraining } from "../../apps/api/src/training/notices";
import { retrainForRevision } from "../../apps/api/src/training/revisions";
import { TRAINING_EVENTS } from "../../apps/api/src/training/types";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import { hoursScene } from "./helpers/people-hours";
import { type Json, ok, type User } from "./helpers/production-floor";

// The Training app from real rows: who may build, assign and see results,
// what a learner gets, tries, skills given and taken back, notices, and that
// no score or answer key leaves its own page.

const heard: { type: string; data: Json }[] = [];

beforeAll(async () => {
  for (const type of Object.values(TRAINING_EVENTS)) {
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

const QUIZ = [
  {
    kind: "single",
    prompt: "Where do you look first?",
    options: [
      { id: "up", text: "Up" },
      { id: "back", text: "Behind you" },
    ],
    correct: ["back"],
  },
  { kind: "true_false", prompt: "Wear a belt", options: [], correct: ["true"] },
];

async function scene() {
  const s = await hoursScene({ apps: ["training"] });
  const base = `/training/${s.workspaceId}`;
  const send = (as: User, method: string, path: string, body?: Json) =>
    s.request(as, method, `${base}/${path}`, body);
  const page = async (access: "public" | "private" = "public") => {
    const [row] = await db
      .insert(pageTable)
      .values({
        workspaceId: s.workspaceId,
        projectId: s.project.id,
        title: "Forklift rules",
        contentMarkdown: "# Slow down",
        access,
        ownerId: s.owner.id,
      })
      .returning();
    if (!row) throw new Error("page");
    return row.id;
  };
  const skill = async () => {
    const [row] = await db
      .insert(skillTable)
      .values({ workspaceId: s.workspaceId, name: "Forklift", validDays: 365 })
      .returning();
    if (!row) throw new Error("skill");
    return row.id;
  };
  /** A published course with the quiz. */
  const course = async (body: Json = {}, quiz: Json[] | null = QUIZ) => {
    const made = await ok(
      await send(s.admin, "POST", "courses", {
        title: "Forklift basics",
        pageIds: [await page()],
        ...body,
      }),
    );
    if (quiz) {
      await ok(
        await send(s.admin, "PUT", `courses/${made.id}/questions`, {
          questions: quiz,
        }),
      );
    }
    await ok(
      await send(s.admin, "POST", `courses/${made.id}/status`, {
        status: "active",
      }),
    );
    return made.id as string;
  };
  const assign = async (courseId: string, targets: Json[], extra: Json = {}) =>
    ok(
      await send(s.admin, "POST", `courses/${courseId}/assignments`, {
        targets,
        ...extra,
      }),
    );
  /** The right answers, or the wrong ones, by question id. */
  const answers = async (as: User, assignmentId: string, right: boolean) => {
    const open = await ok(await send(as, "GET", `my/${assignmentId}`));
    return Object.fromEntries(
      (open.questions as Json[]).map((question) => [
        question.id as string,
        question.kind === "single"
          ? [right ? "back" : "up"]
          : [right ? "true" : "false"],
      ]),
    );
  };
  const handIn = async (as: User, assignmentId: string, right: boolean) =>
    send(as, "POST", `my/${assignmentId}/attempts`, {
      answers: await answers(as, assignmentId, right),
    });
  return { ...s, base, send, page, skill, course, assign, handIn };
}

describe("courses", () => {
  it("lets readers look, only admins build, and hides the key from readers", async () => {
    const s = await scene();
    const id = await s.course();
    for (const as of [s.mia, s.viewer]) {
      const list = await ok(await s.send(as, "GET", "courses"));
      expect(list.courses).toHaveLength(1);
      const one = await ok(await s.send(as, "GET", `courses/${id}`));
      expect(one.questions).toHaveLength(2);
      expect(one.questions.every((q: Json) => q.correct === null)).toBe(true);
      for (const [method, path, body] of [
        ["POST", "courses", { title: "Nope" }],
        ["PATCH", `courses/${id}`, { title: "Nope" }],
        ["PUT", `courses/${id}/questions`, { questions: [] }],
        ["POST", `courses/${id}/status`, { status: "archived" }],
        ["DELETE", `courses/${id}`, undefined],
        [
          "POST",
          `courses/${id}/assignments`,
          { targets: [{ kind: "person", id: s.mia.id }] },
        ],
      ] as const) {
        const res = await s.send(as, method, path, body as Json);
        expect(res.status, `${method} ${path}`).toBe(403);
      }
    }
    const own = await ok(await s.send(s.admin, "GET", `courses/${id}`));
    expect(own.questions[0].correct).toEqual(["back"]);
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect((await s.send(stranger, "GET", "courses")).status).toBe(403);
  });

  it("refuses private pages, empty courses and broken questions", async () => {
    const s = await scene();
    const secret = await s.page("private");
    expect(
      (
        await s.send(s.admin, "POST", "courses", {
          title: "A",
          pageIds: [secret],
        })
      ).status,
    ).toBe(400);
    const made = await ok(
      await s.send(s.admin, "POST", "courses", { title: "A" }),
    );
    expect(
      (
        await s.send(s.admin, "POST", `courses/${made.id}/status`, {
          status: "active",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await s.send(s.admin, "PUT", `courses/${made.id}/questions`, {
          questions: [{ ...QUIZ[0], correct: [] }],
        })
      ).status,
    ).toBe(400);
  });

  it("goes back to draft and can be deleted only while it isn't assigned", async () => {
    const s = await scene();
    const id = await s.course();
    const status = (next: string) =>
      s.send(s.admin, "POST", `courses/${id}/status`, { status: next });
    await ok(await status("draft"));
    await ok(await status("active"));
    const { assignmentIds } = await s.assign(id, [
      { kind: "person", id: s.mia.id },
    ]);
    expect((await status("draft")).status).toBe(409);
    expect((await s.send(s.admin, "DELETE", `courses/${id}`)).status).toBe(409);
    await ok(await status("archived"));
    // An archived course is off the to-do list, and back when published again.
    expect((await ok(await s.send(s.mia, "GET", "my"))).assignments).toEqual(
      [],
    );
    await ok(await status("active"));
    expect(
      (await ok(await s.send(s.mia, "GET", "my"))).assignments,
    ).toHaveLength(1);
    await ok(
      await s.send(s.admin, "DELETE", `assignments/${assignmentIds[0]}`),
    );
    await ok(await s.send(s.admin, "DELETE", `courses/${id}`));
    // Audit entries are written after the answer.
    await vi.waitFor(async () => {
      const log = await db
        .select()
        .from(auditLogTable)
        .where(
          and(
            eq(auditLogTable.workspaceId, s.workspaceId),
            like(auditLogTable.action, "training%"),
          ),
        );
      expect(new Set(log.map((row) => row.action))).toEqual(
        new Set([
          "training_course.created",
          "training_course.status_changed",
          "training_course.deleted",
          "training.assigned",
          "training.unassigned",
        ]),
      );
    });
  });

  it("is gone while the app is off", async () => {
    const s = await scene();
    await s.course();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "training"),
        ),
      );
    for (const path of ["courses", "my"]) {
      expect((await s.send(s.admin, "GET", path)).status).toBe(403);
    }
  });
});

describe("assignments", () => {
  it("reaches a person, a department and the holders of a skill, as they are now", async () => {
    const s = await scene();
    const id = await s.course();
    const skillId = await s.skill();
    const [department] = await db
      .insert(departmentTable)
      .values({ workspaceId: s.workspaceId, name: "Warehouse" })
      .returning();
    await db
      .update(memberProfileTable)
      .set({ departmentId: department?.id })
      .where(eq(memberProfileTable.userId, s.mia.id));
    await db.insert(memberSkillTable).values({
      workspaceId: s.workspaceId,
      skillId,
      userId: s.lead.id,
      trainedOn: day(-10),
    });
    const result = await s.assign(id, [
      { kind: "person", id: s.noah.id },
      { kind: "department", id: department?.id ?? "" },
      { kind: "skill", id: skillId },
    ]);
    expect(result).toMatchObject({ created: 3, skipped: 0 });
    for (const as of [s.noah, s.mia, s.lead]) {
      const mine = await ok(await s.send(as, "GET", "my"));
      expect(mine.assignments, as.name).toHaveLength(1);
    }
    expect((await ok(await s.send(s.viewer, "GET", "my"))).assignments).toEqual(
      [],
    );
    // Pressing Assign twice does no harm.
    expect(
      await s.assign(id, [{ kind: "person", id: s.noah.id }]),
    ).toMatchObject({ created: 0, skipped: 1 });
    // Somebody who joins the department gets it too.
    await db.insert(memberProfileTable).values({
      workspaceId: s.workspaceId,
      userId: s.viewer.id,
      departmentId: department?.id,
    });
    expect(
      (await ok(await s.send(s.viewer, "GET", "my"))).assignments,
    ).toHaveLength(1);
  });

  it("shows results only to people who may assign", async () => {
    const s = await scene();
    const id = await s.course();
    const { assignmentIds } = await s.assign(id, [
      { kind: "person", id: s.mia.id },
    ]);
    await ok(await s.handIn(s.mia, assignmentIds[0], true));
    const path = `assignments/${assignmentIds[0]}/people`;
    for (const as of [s.mia, s.lead, s.viewer]) {
      expect((await s.send(as, "GET", path)).status).toBe(403);
    }
    expect((await ok(await s.send(s.admin, "GET", path))).people).toMatchObject(
      [{ state: "done", method: "quiz", score: 100, attempts: 1 }],
    );
    const completions = (as: User, of: User) =>
      s.send(as, "GET", `people/${of.id}/completions`);
    expect(
      (await ok(await completions(s.mia, s.mia))).completions,
    ).toHaveLength(1);
    expect(
      (await ok(await completions(s.admin, s.mia))).completions,
    ).toHaveLength(1);
    expect((await completions(s.lead, s.mia)).status).toBe(403);
  });

  it("tells people once when assigned, due soon and late, never a score", async () => {
    const s = await scene();
    const id = await s.course();
    const { assignmentIds } = await s.assign(
      id,
      [{ kind: "person", id: s.mia.id }],
      { dueOn: day(10) },
    );
    const notices = async () =>
      (
        await db
          .select()
          .from(notificationTable)
          .where(
            and(
              eq(notificationTable.userId, s.mia.id),
              like(notificationTable.type, "training_%"),
            ),
          )
      ).map((row) => row.type);
    expect(await notices()).toEqual(["training_assigned"]);
    const noon = (offset: number) => new Date(`${day(offset)}T12:00:00Z`);
    await tellAboutTraining(noon(0));
    expect(await notices()).toHaveLength(1);
    await tellAboutTraining(noon(8));
    await tellAboutTraining(noon(8));
    expect(await notices()).toHaveLength(2);
    await tellAboutTraining(noon(11));
    await tellAboutTraining(noon(12));
    expect((await notices()).sort()).toEqual([
      "training_assigned",
      "training_due_soon",
      "training_overdue",
    ]);
    // A finished course stops the reminders, and no text holds a score.
    await ok(await s.handIn(s.mia, assignmentIds[0], true));
    await tellAboutTraining(noon(13));
    expect(await notices()).toHaveLength(3);
    const rows = await db
      .select()
      .from(notificationTable)
      .where(eq(notificationTable.userId, s.mia.id));
    expect(JSON.stringify([rows, heard])).not.toMatch(/score/i);
  });
});

describe("taking a course", () => {
  it("gives the pages and questions without the key, to assigned people only", async () => {
    const s = await scene();
    const id = await s.course();
    const { assignmentIds } = await s.assign(id, [
      { kind: "person", id: s.mia.id },
    ]);
    const open = await ok(await s.send(s.mia, "GET", `my/${assignmentIds[0]}`));
    expect(open.pages[0]).toMatchObject({ markdown: "# Slow down" });
    expect(JSON.stringify(open.questions)).not.toContain('"correct":[');
    expect((await s.send(s.noah, "GET", `my/${assignmentIds[0]}`)).status).toBe(
      404,
    );
    expect(
      (
        await s.send(s.noah, "POST", `my/${assignmentIds[0]}/attempts`, {
          answers: {},
        })
      ).status,
    ).toBe(404);
  });

  it("stops showing a page once it is private, or its project is closed to the reader", async () => {
    const s = await scene();
    const pageId = await s.page();
    const other = await s.page();
    const id = await s.course({ pageIds: [pageId, other] });
    const { assignmentIds } = await s.assign(id, [
      { kind: "person", id: s.mia.id },
    ]);
    const mine = async () =>
      (await ok(await s.send(s.mia, "GET", `my/${assignmentIds[0]}`)))
        .pages as Json[];
    const seen = async (as: User) =>
      (await ok(await s.send(as, "GET", `courses/${id}`))).pages as Json[];
    const gone = { title: null, missing: true };

    // Made private after it was added: nobody reads it here, not even the
    // page's owner, and the rest of the course can still be changed.
    const access = (value: "public" | "private") =>
      db
        .update(pageTable)
        .set({ access: value })
        .where(eq(pageTable.id, pageId));
    await access("private");
    const [closed, open] = await mine();
    expect(closed).toMatchObject({ ...gone, markdown: "" });
    expect(open).toMatchObject({ missing: false, markdown: "# Slow down" });
    for (const as of [s.owner, s.admin, s.viewer]) {
      expect((await seen(as))[0]).toMatchObject(gone);
    }
    const third = await s.page();
    await ok(
      await s.send(s.admin, "PATCH", `courses/${id}`, {
        pageIds: [pageId, other, third],
      }),
    );
    await ok(
      await s.send(s.admin, "PATCH", `courses/${id}`, {
        pageIds: [pageId, other],
      }),
    );
    await access("public");
    expect((await mine())[0]).toMatchObject({ missing: false });

    // The project becomes restricted: only people who can open it read on.
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    for (const page of await mine()) {
      expect(page).toMatchObject({ ...gone, restricted: false, markdown: "" });
    }
    expect((await seen(s.viewer))[0]).toMatchObject(gone);
    expect((await seen(s.admin))[0]).toMatchObject({
      missing: false,
      restricted: true,
      title: "Forklift rules",
    });
    await db
      .insert(projectMemberTable)
      .values({ projectId: s.project.id, userId: s.mia.id, role: "viewer" });
    expect((await mine())[0]).toMatchObject({
      missing: false,
      markdown: "# Slow down",
    });
  });

  it("counts tries, and a pass ends the course and gives the skill", async () => {
    const s = await scene();
    const skillId = await s.skill();
    const id = await s.course({
      maxAttempts: 2,
      grantSkillId: skillId,
      skillValidDays: 30,
    });
    const { assignmentIds } = await s.assign(id, [
      { kind: "person", id: s.mia.id },
      { kind: "person", id: s.noah.id },
    ]);
    const [mia, noah] = assignmentIds as [string, string];
    expect(await ok(await s.handIn(s.mia, mia, false))).toMatchObject({
      passed: false,
      score: 0,
      attemptsLeft: 1,
    });
    expect(await ok(await s.handIn(s.mia, mia, true))).toMatchObject({
      passed: true,
      score: 100,
    });
    const held = () =>
      db
        .select()
        .from(memberSkillTable)
        .where(eq(memberSkillTable.userId, s.mia.id));
    expect(await held()).toMatchObject([
      { skillId, trainedOn: day(), expiresOn: day(30) },
    ]);
    expect((await s.handIn(s.mia, mia, true)).status).toBe(409);
    // Noah runs out of tries; someone records it by hand.
    await ok(await s.handIn(s.noah, noah, false));
    await ok(await s.handIn(s.noah, noah, false));
    expect((await s.handIn(s.noah, noah, true)).status).toBe(409);
    await ok(
      await s.send(s.admin, "POST", `assignments/${noah}/completions`, {
        userId: s.noah.id,
      }),
    );
    // Undo takes back the skill the course gave, and the course is open again.
    const roster = await ok(
      await s.send(s.admin, "GET", `assignments/${mia}/people`),
    );
    const undone = await ok(
      await s.send(
        s.admin,
        "DELETE",
        `completions/${roster.people[0].completionId}`,
      ),
    );
    expect(undone).toEqual({ deleted: true, skillRemoved: true });
    expect(await held()).toEqual([]);
    expect(
      (await ok(await s.send(s.mia, "GET", "my"))).assignments[0].state,
    ).toBe("to_do");
  });

  it("keeps a skill the person already had when a completion is undone", async () => {
    const s = await scene();
    const skillId = await s.skill();
    await db.insert(memberSkillTable).values({
      workspaceId: s.workspaceId,
      skillId,
      userId: s.mia.id,
      trainedOn: day(-100),
    });
    const id = await s.course({ grantSkillId: skillId }, null);
    const { assignmentIds } = await s.assign(id, [
      { kind: "person", id: s.mia.id },
    ]);
    expect(
      (
        await s.send(s.mia, "POST", `my/${assignmentIds[0]}/attempts`, {
          answers: {},
        })
      ).status,
    ).toBe(409);
    await ok(await s.send(s.mia, "POST", `my/${assignmentIds[0]}/read`));
    const roster = await ok(
      await s.send(s.admin, "GET", `assignments/${assignmentIds[0]}/people`),
    );
    expect(
      await ok(
        await s.send(
          s.admin,
          "DELETE",
          `completions/${roster.people[0].completionId}`,
        ),
      ),
    ).toMatchObject({ skillRemoved: false });
    expect(
      await db
        .select()
        .from(memberSkillTable)
        .where(eq(memberSkillTable.userId, s.mia.id)),
    ).toHaveLength(1);
  });
});

describe("courses that read a controlled document", () => {
  it("show the approved copy and assign again when a new revision takes effect", async () => {
    const s = await scene();
    const courseId = await s.course({}, null);
    const detail = await ok(
      await s.send(s.admin, "GET", `courses/${courseId}`),
    );
    expect(detail.retrainOnRevision).toBe(true);
    const pageId = detail.pages[0].id as string;
    const [document] = await db
      .insert(controlledDocumentTable)
      .values({
        workspaceId: s.workspaceId,
        number: "DOC-1",
        title: "Forklift rules",
        kind: "procedure",
      })
      .returning();
    const revision = async (
      number: number,
      status: "effective" | "retired",
    ) => {
      // One revision of a document is in force at a time.
      if (status === "effective" && number > 2) {
        await db
          .update(controlledDocumentRevisionTable)
          .set({ status: "retired" })
          .where(eq(controlledDocumentRevisionTable.revision, number - 1));
      }
      const [row] = await db
        .insert(controlledDocumentRevisionTable)
        .values({
          workspaceId: s.workspaceId,
          documentId: document?.id ?? "",
          revision: number,
          status,
          bodyPageId: pageId,
          bodyTitle: `Forklift rules ${number}`,
          bodyMarkdown: `# Approved ${number}`,
          effectiveAt: new Date(),
        })
        .returning();
      return row?.id ?? "";
    };
    await revision(1, "effective");
    const shown = await ok(await s.send(s.admin, "GET", `courses/${courseId}`));
    expect(shown.pages[0]).toMatchObject({
      title: "Forklift rules 1",
      controlled: { number: "DOC-1", revision: 1 },
    });

    const assigned = await s.assign(courseId, [
      { kind: "person", id: s.mia.id },
    ]);
    const first = assigned.assignmentIds[0] as string;
    const open = await ok(await s.send(s.mia, "GET", `my/${first}`));
    expect(open.pages[0].markdown).toBe("# Approved 1");
    await ok(
      await s.send(s.admin, "POST", `assignments/${first}/completions`, {
        userId: s.mia.id,
      }),
    );
    // The completion has to be older than the new revision, whatever the
    // clocks of the test and of the database say.
    await db
      .update(trainingCompletionTable)
      .set({ createdAt: new Date(Date.now() - 60_000) });
    await db
      .update(trainingAssignmentTable)
      .set({ createdAt: new Date(Date.now() - 120_000) });

    // Revision 1 only: nothing to take again.
    expect(
      await retrainForRevision({
        workspaceId: s.workspaceId,
        userId: s.admin.id,
        revisionId: await revision(0, "retired"),
      }),
    ).toBe(0);
    await db
      .update(controlledDocumentRevisionTable)
      .set({ status: "retired" })
      .where(eq(controlledDocumentRevisionTable.revision, 1));
    const second = await revision(2, "effective");
    expect(
      await retrainForRevision({
        workspaceId: s.workspaceId,
        userId: s.admin.id,
        revisionId: second,
      }),
    ).toBe(1);
    const mine = await ok(await s.send(s.mia, "GET", "my"));
    expect(JSON.stringify(mine)).toContain("New revision 2 of DOC-1");
    // The hourly job has not run: she hears of it at once.
    expect(
      await db
        .select({ id: notificationTable.id })
        .from(notificationTable)
        .where(
          and(
            eq(notificationTable.userId, s.mia.id),
            eq(notificationTable.type, "training_assigned"),
          ),
        ),
    ).toHaveLength(2);

    // Mia is asked already: the same revision again, or another one before
    // she caught up, adds no second assignment.
    expect(
      await retrainForRevision({
        workspaceId: s.workspaceId,
        userId: s.admin.id,
        revisionId: second,
      }),
    ).toBe(0);
    const third = await revision(3, "effective");
    expect(
      await retrainForRevision({
        workspaceId: s.workspaceId,
        userId: s.admin.id,
        revisionId: third,
      }),
    ).toBe(0);
    const again = (await ok(await s.send(s.mia, "GET", "my"))) as {
      assignments: { assignmentId: string; courseId: string }[];
    };
    const forCourse = again.assignments.filter(
      (row) => row.courseId === courseId && row.assignmentId !== first,
    );
    expect(forCourse).toHaveLength(1);

    // Once she has finished it again, the next revision asks her again.
    await ok(
      await s.send(
        s.admin,
        "POST",
        `assignments/${forCourse[0]?.assignmentId}/completions`,
        { userId: s.mia.id },
      ),
    );
    // Asked, then finished, both before the next revision (see above).
    await db
      .update(trainingAssignmentTable)
      .set({ createdAt: new Date(Date.now() - 60_000) });
    await db
      .update(trainingCompletionTable)
      .set({ createdAt: new Date(Date.now() - 30_000) });

    // Turned off on the course: nobody is asked again.
    await ok(
      await s.send(s.admin, "PATCH", `courses/${courseId}`, {
        retrainOnRevision: false,
      }),
    );
    const fourth = await revision(4, "effective");
    expect(
      await retrainForRevision({
        workspaceId: s.workspaceId,
        userId: s.admin.id,
        revisionId: fourth,
      }),
    ).toBe(0);
    await ok(
      await s.send(s.admin, "PATCH", `courses/${courseId}`, {
        retrainOnRevision: true,
      }),
    );
    expect(
      await retrainForRevision({
        workspaceId: s.workspaceId,
        userId: s.admin.id,
        revisionId: fourth,
      }),
    ).toBe(1);
  });
});
