import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import db from "../../apps/api/src/database";
import {
  columnTable,
  recordAttachmentTable,
  recordEventTable,
  taskTable,
  workInstructionRunTable,
  workInstructionStepRecordTable,
  workOrderOperationTable,
  workOrderTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import {
  instructionFinishProblems,
  publishedVersions,
  taskInstructionProblems,
} from "../../apps/api/src/work-instruction/service";
import { resetTestDatabase } from "./helpers/database";
import {
  type InstructionScene,
  instructionScene,
} from "./helpers/work-instructions";

// Going through an instruction for an operation or a task: starting, the
// answers, photos, finishing, the override, and what a required one blocks.

let storageDir: string;
const finished: Record<string, unknown>[] = [];

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-runs-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
  await subscribeToEvent<Record<string, unknown>>(
    "work_instruction.run_finished",
    async (data) => {
      finished.push(data);
    },
  );
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDatabase();
  finished.length = 0;
});

const STEPS = [
  { title: "Read", required: true },
  {
    title: "Torque",
    checkKind: "number",
    min: "20",
    max: "25",
    unit: "Nm",
    required: true,
  },
  { title: "Photo", checkKind: "photo" },
];

const runUrl = (s: InstructionScene, runId: string) =>
  `${s.base}/runs/${runId}`;

describe("a run for an operation", () => {
  it("is one run for two people who start at once, and keeps its version", async () => {
    const s = await instructionScene();
    const made = await s.instruction(STEPS);
    const operation = await s.operation(made.versionId);
    const url = `${s.base}/operations/${operation.id}`;
    const state = await s.ok(s.viewer, "GET", url);
    expect(state).toMatchObject({
      instruction: { id: made.id },
      version: { version: 1 },
      required: true,
      open: null,
      finished: null,
    });
    const [a, b] = await Promise.all([
      s.ok(s.member, "POST", `${url}/runs`, {}),
      s.ok(s.member, "POST", `${url}/runs`, {}),
    ]);
    expect(a.id).toBe(b.id);
    expect(await db.select().from(workInstructionRunTable)).toHaveLength(1);

    // A new version changes nothing for the run or the operation.
    const draft = await s.ok(s.owner, "POST", `${made.path}/versions`, {});
    await s.ok(
      s.owner,
      "POST",
      `${made.path}/versions/${draft.id}/publish`,
      {},
    );
    expect(await s.ok(s.member, "GET", runUrl(s, a.id))).toMatchObject({
      version: 1,
      newerVersion: 2,
    });
    expect((await s.ok(s.member, "GET", url)).version.version).toBe(1);
  });

  it("takes answers that fit, keeps every one, and counts the newest", async () => {
    const s = await instructionScene();
    const made = await s.instruction(STEPS);
    const operation = await s.operation(made.versionId);
    const run = await s.ok(
      s.member,
      "POST",
      `${s.base}/operations/${operation.id}/runs`,
      {},
    );
    const [read, torque, photo] = run.steps;
    const answer = (stepId: string, body: unknown, as = s.member) =>
      s.request(as, "POST", `${runUrl(s, run.id)}/steps/${stepId}`, body);

    for (const value of ["tight", true, null, undefined]) {
      expect((await answer(torque.id, { value })).status).toBe(400);
    }
    const low = await answer(torque.id, { value: 18 });
    expect(low.json.steps[1].record).toMatchObject({
      value: "18",
      passed: false,
    });
    const fixed = await answer(torque.id, {
      value: "22.5",
      note: "Tightened again",
      idempotencyKey: "torque-second",
    });
    expect(fixed.json.steps[1].record).toMatchObject({
      value: "22.5",
      passed: true,
      note: "Tightened again",
      recordedBy: "Integration member",
    });
    await answer(torque.id, { value: "30", idempotencyKey: "torque-second" });
    expect(
      await db
        .select()
        .from(workInstructionStepRecordTable)
        .where(eq(workInstructionStepRecordTable.stepId, torque.id)),
    ).toHaveLength(2);

    // Sent late by a device without a connection: the time it was given
    // counts, so it doesn't replace what someone answered after it.
    const startedAt = Date.parse(fixed.json.startedAt);
    const late = await answer(torque.id, {
      value: "19",
      occurredAt: new Date(startedAt - 60_000).toISOString(),
    });
    expect(late.json.steps[1].record.value).toBe("22.5");
    const ahead = await answer(torque.id, {
      value: "23",
      occurredAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(ahead.json.steps[1].record.value).toBe("23");
    expect(
      Date.parse(ahead.json.steps[1].record.recordedAt),
    ).toBeLessThanOrEqual(Date.now());

    // A photo has to be one of this run's.
    expect((await answer(photo.id, { fileId: "nope" })).status).toBe(400);
    const foreign = await s.file("work_instruction", made.id);
    expect((await answer(photo.id, { fileId: foreign })).status).toBe(400);
    const own = await s.file("work_instruction_run", run.id);
    const withPhoto = await answer(photo.id, { fileId: own });
    expect(withPhoto.json.steps[2].record.photo.id).toBe(own);
    const files = `/workspace/${s.workspaceId}/records/work_instruction_run/${run.id}/files`;
    expect(
      (await s.request(s.member, "DELETE", `${files}/${own}`)).status,
    ).toBe(409);

    // A viewer reads along but answers nothing.
    expect((await answer(read.id, {}, s.viewer)).status).toBe(403);
    expect((await s.ok(s.viewer, "GET", runUrl(s, run.id))).canRun).toBe(false);
    const unknown = await answer("nope", {});
    expect(unknown.status).toBe(404);
  });

  it("finishes only when required steps are answered", async () => {
    const s = await instructionScene();
    const made = await s.instruction(STEPS);
    const operation = await s.operation(made.versionId);
    const problems = async () =>
      (await instructionFinishProblems(db, operation.id)).map((problem) => [
        problem.code,
        problem.severity,
      ]);
    expect(await problems()).toEqual([["instruction_not_started", "block"]]);
    const start = `${s.base}/operations/${operation.id}/runs`;
    const run = await s.ok(s.member, "POST", start, {});
    expect(await problems()).toEqual([["instruction_not_finished", "block"]]);

    const finish = `${runUrl(s, run.id)}/finish`;
    const early = await s.request(s.member, "POST", finish, {});
    expect(early.status).toBe(422);
    expect(early.json).toMatchObject({
      code: "PREFLIGHT_BLOCKED",
      problems: [{ code: "instruction_steps_open", values: { count: 2 } }],
    });
    const [read, torque] = run.steps;
    const step = (id: string) => `${runUrl(s, run.id)}/steps/${id}`;
    await s.ok(s.member, "POST", step(read.id), {});
    // A failed check is an answer.
    await s.ok(s.member, "POST", step(torque.id), { value: "1" });
    const done = await s.ok(s.member, "POST", finish, {});
    expect(done).toMatchObject({
      finishedBy: "Integration member",
      overrideReason: null,
      canRun: false,
    });
    // A second press changes nothing and tells nobody twice.
    await s.ok(s.member, "POST", finish, {});
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({
      runId: run.id,
      taskId: operation.taskId,
      operationId: operation.id,
      failedChecks: 1,
      overridden: false,
    });
    expect(JSON.stringify(finished)).not.toContain("Torque");
    expect(await problems()).toEqual([]);

    const late = await s.request(s.member, "POST", step(read.id), {});
    expect(late.status).toBe(409);
    const gone = await s.request(s.owner, "DELETE", runUrl(s, run.id));
    expect(gone.status).toBe(409);
    // It can be done again; the finished one stays.
    const again = await s.ok(s.member, "POST", start, {});
    expect(again.id).not.toBe(run.id);
    expect(await problems()).toEqual([]);
    const [history] = await db
      .select()
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.recordId, operation.orderId),
          eq(recordEventTable.action, "instruction_finished"),
        ),
      );
    expect(history?.changes).toMatchObject({ operation: "Cut", version: 1 });
  });

  it("is finished early only with a reason and work_order:supervise", async () => {
    const s = await instructionScene();
    const made = await s.instruction(STEPS);
    const operation = await s.operation(made.versionId);
    const run = await s.ok(
      s.member,
      "POST",
      `${s.base}/operations/${operation.id}/runs`,
      {},
    );
    const finish = `${runUrl(s, run.id)}/finish`;
    const seen = await s.ok(s.operator, "GET", runUrl(s, run.id));
    expect(seen).toMatchObject({ canRun: true, canOverride: false });
    const refused = await s.request(s.operator, "POST", finish, {
      overrideReason: "In a hurry",
    });
    expect(refused.status).toBe(403);
    // A member edits work orders but doesn't supervise them.
    expect((await s.ok(s.member, "GET", runUrl(s, run.id))).canOverride).toBe(
      false,
    );
    const memberTry = await s.request(s.member, "POST", finish, {
      overrideReason: "Gauge is broken",
    });
    expect(memberTry.status).toBe(403);
    expect(memberTry.text).toContain("work_order:supervise");
    expect(
      (await s.request(s.admin, "POST", finish, { overrideReason: " " }))
        .status,
    ).toBe(422);
    expect((await s.ok(s.admin, "GET", runUrl(s, run.id))).canOverride).toBe(
      true,
    );
    const done = await s.ok(s.admin, "POST", finish, {
      overrideReason: " Gauge is broken ",
    });
    expect(done.overrideReason).toBe("Gauge is broken");
    const [history] = await db
      .select({ changes: recordEventTable.changes })
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.recordId, operation.orderId),
          eq(recordEventTable.action, "instruction_finished"),
        ),
      );
    expect(history?.changes).toMatchObject({ reason: "Gauge is broken" });
    expect(finished[0]).toMatchObject({ overridden: true });
    expect(JSON.stringify(finished)).not.toContain("Gauge is broken");
    expect(await instructionFinishProblems(db, operation.id)).toEqual([]);
  });

  it("starts only on released work, and asks for its own lot", async () => {
    const s = await instructionScene();
    const made = await s.instruction();
    const draft = await s.operation(made.versionId, { status: "draft" });
    const start = (id: string, body = {}) =>
      s.request(s.member, "POST", `${s.base}/operations/${id}/runs`, body);
    expect((await start(draft.id)).status).toBe(409);
    const open = await s.operation(made.versionId);
    expect((await start(open.id, { lotId: "nope" })).status).toBe(400);
    await db
      .update(workOrderTable)
      .set({ status: "paused", pausedFrom: "released" })
      .where(eq(workOrderTable.id, open.orderId));
    expect((await start(open.id)).status).toBe(409);
    await db
      .update(workOrderTable)
      .set({ status: "in_progress", pausedFrom: null })
      .where(eq(workOrderTable.id, open.orderId));
    await db
      .update(workOrderOperationTable)
      .set({ status: "done" })
      .where(eq(workOrderOperationTable.id, open.id));
    expect((await start(open.id)).status).toBe(409);
    await db
      .update(workOrderOperationTable)
      .set({ status: "ready", instructionVersionId: null })
      .where(eq(workOrderOperationTable.id, open.id));
    expect((await start(open.id)).status).toBe(409);
  });

  it("is a missing run to people who can't see the project", async () => {
    const s = await instructionScene();
    const made = await s.instruction(STEPS);
    const secret = await s.task(s.hidden.id, "Secret");
    await s.ok(s.owner, "PUT", `${s.base}/tasks/${secret}`, {
      instructionId: made.id,
    });
    const run = await s.ok(s.owner, "POST", `${s.base}/tasks/${secret}/runs`);
    const photo = await s.file("work_instruction_run", run.id);
    const files = `/workspace/${s.workspaceId}`;
    for (const person of [s.member, s.viewer, s.guest, s.stranger]) {
      for (const [method, url, body] of [
        ["GET", runUrl(s, run.id), undefined],
        ["DELETE", runUrl(s, run.id), undefined],
        ["POST", `${runUrl(s, run.id)}/finish`, {}],
        ["POST", `${runUrl(s, run.id)}/steps/${run.steps[0].id}`, {}],
        ["GET", `${s.base}/tasks/${secret}`, undefined],
        ["POST", `${s.base}/tasks/${secret}/runs`, undefined],
        [
          "GET",
          `${files}/records/work_instruction_run/${run.id}/files`,
          undefined,
        ],
        ["GET", `${files}/record-files/${photo}`, undefined],
      ] as const) {
        const res = await s.request(person, method, url, body);
        expect([403, 404], `${method} ${url}`).toContain(res.status);
        expect(res.text).not.toContain("Secret");
      }
    }
    expect(
      (await s.request(s.member, "GET", `${made.path}/runs`)).json.runs,
    ).toEqual([]);
    expect((await s.ok(s.owner, "GET", `${made.path}/runs`)).runs).toHaveLength(
      1,
    );
  });

  it("lists runs on plain tasks only for people who read tasks", async () => {
    const s = await instructionScene();
    const made = await s.instruction(STEPS);
    const operation = await s.operation(made.versionId);
    const task = await s.task();
    await s.ok(s.owner, "PUT", `${s.base}/tasks/${task}`, {
      instructionId: made.id,
    });
    const onTask = await s.ok(s.owner, "POST", `${s.base}/tasks/${task}/runs`);
    const onOrder = await s.ok(
      s.owner,
      "POST",
      `${s.base}/operations/${operation.id}/runs`,
      {},
    );
    const listed = async () =>
      (await s.ok(s.member, "GET", `${made.path}/runs`)).runs
        .map((run: { id: string }) => run.id)
        .sort();
    expect(await listed()).toEqual([onTask.id, onOrder.id].sort());

    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "reader",
      permission: JSON.stringify({
        workspace: ["read"],
        project: ["read"],
        work_instruction: ["read"],
      }),
    });
    await db
      .update(workspaceUserTable)
      .set({ role: "reader" })
      .where(
        and(
          eq(workspaceUserTable.workspaceId, s.workspaceId),
          eq(workspaceUserTable.userId, s.member.id),
        ),
      );
    expect(await listed()).toEqual([onOrder.id]);
  });

  it("can be thrown away while open, with its photos", async () => {
    const s = await instructionScene();
    const made = await s.instruction(STEPS);
    const operation = await s.operation(made.versionId);
    const url = `${s.base}/operations/${operation.id}/runs`;
    const run = await s.ok(s.admin, "POST", url, {});
    await s.file("work_instruction_run", run.id);
    expect(
      (await s.request(s.member, "DELETE", runUrl(s, run.id))).status,
    ).toBe(403);
    await s.ok(s.owner, "DELETE", runUrl(s, run.id));
    expect(
      await db
        .select()
        .from(recordAttachmentTable)
        .where(eq(recordAttachmentTable.recordId, run.id)),
    ).toEqual([]);
    const mine = await s.ok(s.member, "POST", url, {});
    await s.ok(s.member, "DELETE", runUrl(s, mine.id));
  });
});

describe("the instruction of a task", () => {
  const complete = (s: InstructionScene, taskId: string, status = "done") =>
    s.request(s.owner, "PUT", `/task/status/${taskId}`, { status });

  it("keeps the task open until it is finished", async () => {
    const s = await instructionScene();
    const made = await s.instruction([{ title: "Read", required: true }]);
    const taskId = await s.task();
    const url = `${s.base}/tasks/${taskId}`;
    await s.ok(s.member, "PUT", url, {
      instructionId: made.id,
      required: true,
    });
    const refused = await complete(s, taskId);
    expect(refused.status).toBe(409);
    expect(refused.text).toContain("Fit the bracket");
    // Other moves stay free.
    const [started] = await db
      .select()
      .from(columnTable)
      .where(
        and(
          eq(columnTable.projectId, s.project.id),
          eq(columnTable.group, "started"),
        ),
      )
      .limit(1);
    expect((await complete(s, taskId, started?.slug)).status).toBe(200);

    const run = await s.ok(s.member, "POST", `${url}/runs`);
    await s.ok(
      s.member,
      "POST",
      `${runUrl(s, run.id)}/steps/${run.steps[0].id}`,
      {},
    );
    expect((await complete(s, taskId)).status).toBe(409);
    await s.ok(s.member, "POST", `${runUrl(s, run.id)}/finish`, {});
    expect(await taskInstructionProblems(db, taskId)).toEqual([]);

    // A newer version doesn't ask for it again.
    const draft = await s.ok(s.owner, "POST", `${made.path}/versions`, {});
    await s.ok(
      s.owner,
      "POST",
      `${made.path}/versions/${draft.id}/publish`,
      {},
    );
    expect((await complete(s, taskId)).status).toBe(200);
    const [task] = await db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, taskId));
    expect(task?.status).toBe("done");
  });

  it("holds for bulk changes and the full task update too", async () => {
    const s = await instructionScene();
    const made = await s.instruction([{ title: "Read", required: true }]);
    const taskId = await s.task();
    const free = await s.task(s.project.id, "Free");
    await s.ok(s.owner, "PUT", `${s.base}/tasks/${taskId}`, {
      instructionId: made.id,
      required: true,
    });
    const bulk = await s.request(s.owner, "PATCH", "/task/bulk", {
      taskIds: [taskId, free],
      operation: "updateStatus",
      value: "done",
    });
    expect(bulk.status, bulk.text).toBe(409);
    const rows = await db
      .select({ status: taskTable.status })
      .from(taskTable)
      .where(eq(taskTable.projectId, s.project.id));
    expect(rows.map((row) => row.status)).not.toContain("done");
  });

  it("blocks nothing while optional, unpublished, archived or with the app off", async () => {
    const s = await instructionScene();
    const published = await s.instruction();
    const draft = await s.instruction([], { publish: false });
    const link = (taskId: string, instructionId: string, required: boolean) =>
      s.ok(s.owner, "PUT", `${s.base}/tasks/${taskId}`, {
        instructionId,
        required,
      });
    const [optional, unpublished, put_away, off] = [
      await s.task(),
      await s.task(),
      await s.task(),
      await s.task(),
    ];
    await link(optional, published.id, false);
    await link(unpublished, draft.id, true);
    expect((await complete(s, optional)).status).toBe(200);
    expect((await complete(s, unpublished)).status).toBe(200);
    expect(
      (await s.request(s.member, "POST", `${s.base}/tasks/${unpublished}/runs`))
        .status,
    ).toBe(409);

    await link(put_away, published.id, true);
    await link(off, published.id, true);
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "production"));
    expect((await complete(s, off)).status).toBe(200);
    await db
      .update(workspaceAppTable)
      .set({ enabled: true })
      .where(eq(workspaceAppTable.appKey, "production"));
    expect((await complete(s, put_away)).status).toBe(409);
    await s.ok(s.owner, "POST", `${published.path}/archive`);
    expect(
      (await publishedVersions(db, s.workspaceId, [published.id])).size,
    ).toBe(0);
    expect((await complete(s, put_away)).status).toBe(200);
    const again = await s.request(
      s.owner,
      "PUT",
      `${s.base}/tasks/${await s.task()}`,
      { instructionId: published.id },
    );
    expect(again.status).toBe(409);
  });

  it("is loosened only by people who may finish without it", async () => {
    const s = await instructionScene();
    const made = await s.instruction();
    const other = await s.instruction();
    const url = `${s.base}/tasks/${await s.task()}`;
    expect(
      (await s.request(s.viewer, "PUT", url, { instructionId: made.id }))
        .status,
    ).toBe(403);
    await s.ok(s.member, "PUT", url, {
      instructionId: made.id,
      required: true,
    });
    // Saving the same thing again is fine for everyone who may link.
    await s.ok(s.member, "PUT", url, {
      instructionId: made.id,
      required: true,
    });
    for (const [method, body] of [
      ["PUT", { instructionId: made.id, required: false }],
      ["PUT", { instructionId: other.id, required: true }],
      ["DELETE", undefined],
    ] as const) {
      const res = await s.request(s.operator, method, url, body);
      expect(res.status).toBe(403);
    }
    const state = await s.ok(s.admin, "DELETE", url);
    expect(state.instruction).toBeNull();
    const strange = await s.request(s.owner, "PUT", url, {
      instructionId: "nope",
    });
    expect(strange.status).toBe(404);
  });

  it("takes its runs and their photos with a deleted task", async () => {
    const s = await instructionScene();
    const made = await s.instruction();
    const taskId = await s.task();
    await s.ok(s.owner, "PUT", `${s.base}/tasks/${taskId}`, {
      instructionId: made.id,
    });
    const run = await s.ok(s.owner, "POST", `${s.base}/tasks/${taskId}/runs`);
    await s.file("work_instruction_run", run.id);
    await s.ok(s.owner, "DELETE", `/task/${taskId}`);
    // In the trash it reads as missing.
    expect((await s.request(s.owner, "GET", runUrl(s, run.id))).status).toBe(
      404,
    );
    const { removeTaskOwnedRecordData } = await import(
      "../../apps/api/src/record-link/service"
    );
    await db.transaction((tx) => removeTaskOwnedRecordData(tx, [taskId]));
    await db.delete(taskTable).where(eq(taskTable.id, taskId));
    expect(
      await db
        .select()
        .from(recordAttachmentTable)
        .where(eq(recordAttachmentTable.recordId, run.id)),
    ).toEqual([]);
    expect(await db.select().from(workInstructionRunTable)).toEqual([]);
  });
});
