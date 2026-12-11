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
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  itemMethodOperationTable,
  recordAttachmentTable,
  workInstructionTable,
  workInstructionVersionTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { instructionScene } from "./helpers/work-instructions";

// The work instruction register: drafts and their steps, publishing, new
// versions, comparing, duplicating, files, and who may do what.

let storageDir: string;

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-instructions-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDatabase();
});

describe("writing a work instruction", () => {
  it("goes from a draft to a published version that can't change", async () => {
    const s = await instructionScene();
    const made = await s.ok(s.owner, "POST", `${s.base}/instructions`, {
      name: "  Fit the bracket ",
      itemId: s.itemId,
    });
    expect(made).toMatchObject({
      number: "WI-00001",
      name: "Fit the bracket",
      status: "draft",
      item: { number: "BRACKET" },
      published: null,
      draft: { version: 1, stepCount: 0 },
      deletable: true,
    });
    const version = `${s.base}/instructions/${made.id}/versions/${made.draft.id}`;
    const empty = await s.request(s.owner, "POST", `${version}/publish`, {});
    expect(empty.status).toBe(422);

    await s.ok(s.owner, "POST", `${version}/steps`, {
      title: "Clean",
      content: "Use **gloves**.\n\n- wipe\n- dry",
      videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });
    const draft = await s.ok(s.owner, "POST", `${version}/steps`, {
      title: "Torque",
      checkKind: "number",
      checkLabel: "Torque reached",
      min: "20",
      max: "25.5",
      unit: "Nm",
      required: true,
      options: ["ignored", "for numbers"],
    });
    expect(draft.steps).toMatchObject([
      { title: "Clean", position: 0, checkKind: null },
      {
        title: "Torque",
        position: 1,
        min: "20",
        max: "25.5",
        unit: "Nm",
        options: [],
        required: true,
      },
    ]);
    const [first, second] = draft.steps;
    const ordered = await s.ok(s.owner, "POST", `${version}/steps/order`, {
      stepIds: [second.id, first.id],
    });
    expect(ordered.steps.map((step: { title: string }) => step.title)).toEqual([
      "Torque",
      "Clean",
    ]);
    const stale = await s.request(s.owner, "POST", `${version}/steps/order`, {
      stepIds: [second.id],
    });
    expect(stale.status).toBe(409);

    const lastYear = new Date("2025-01-01T00:00:00.000Z");
    await db
      .update(workInstructionTable)
      .set({ updatedAt: lastYear })
      .where(eq(workInstructionTable.id, made.id));
    const published = await s.ok(s.owner, "POST", `${version}/publish`, {
      note: "First",
    });
    expect(published).toMatchObject({
      status: "published",
      draft: null,
      published: { version: 1, stepCount: 2 },
      deletable: false,
    });
    // Writing steps and publishing count as a change of the instruction.
    expect(Date.parse(published.updatedAt)).toBeGreaterThan(lastYear.getTime());
    for (const [method, suffix, body] of [
      ["POST", "/steps", { title: "More" }],
      ["PATCH", `/steps/${first.id}`, { title: "Other" }],
      ["DELETE", `/steps/${first.id}`, undefined],
      ["POST", "/steps/order", { stepIds: [first.id, second.id] }],
      ["POST", "/publish", {}],
      ["DELETE", "", undefined],
    ] as const) {
      const res = await s.request(s.owner, method, `${version}${suffix}`, body);
      expect(res.status, `${method} ${suffix}`).toBe(409);
    }
    const gone = await s.request(
      s.owner,
      "DELETE",
      `${s.base}/instructions/${made.id}`,
    );
    expect(gone.status).toBe(409);
  });

  it("cleans the text and refuses bad checks and addresses", async () => {
    const s = await instructionScene();
    const { version } = await s.instruction([], { publish: false });
    const post = (body: unknown) =>
      s.request(s.owner, "POST", `${version}/steps`, body);
    const dirty = await post({
      title: "Dirty",
      content: "Hi <script>alert(1)</script><img src=x onerror=alert(1)>",
    });
    expect(dirty.status).toBe(201);
    expect(dirty.json.steps[0].content).not.toContain("<script");
    expect(dirty.json.steps[0].content).not.toContain("<img");

    for (const body of [
      { title: "" },
      { title: "V", videoUrl: "javascript:alert(1)" },
      { title: "V", videoUrl: "https://me:secret@video.example/a" },
      { title: "N", checkKind: "number", min: "5", max: "1" },
      { title: "N", checkKind: "number", min: "five" },
      { title: "L", checkKind: "list", options: ["only one", " "] },
      { title: "F", media: [{ fileId: "nope" }] },
    ]) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("keeps one draft, copies the published version, and says what changed", async () => {
    const s = await instructionScene();
    const made = await s.instruction([
      { title: "Clean", content: "Wipe" },
      { title: "Torque" },
      { title: "Paint" },
    ]);
    const draft = await s.ok(s.owner, "POST", `${made.path}/versions`, {});
    expect(draft).toMatchObject({ version: 2, status: "draft" });
    expect(draft.steps).toHaveLength(3);
    const twice = await s.request(s.owner, "POST", `${made.path}/versions`, {});
    expect(twice.status).toBe(409);

    const version = `${made.path}/versions/${draft.id}`;
    const [clean, , paint] = draft.steps;
    await s.ok(s.owner, "PATCH", `${version}/steps/${clean.id}`, {
      content: "Wipe twice",
    });
    await s.ok(s.owner, "DELETE", `${version}/steps/${paint.id}`);
    await s.ok(s.owner, "POST", `${version}/steps`, { title: "Pack" });
    const compare = `${made.path}/compare?from=${made.versionId}&to=${draft.id}`;
    const { changes } = await s.ok(s.owner, "GET", compare);
    expect(
      changes.map((change: Record<string, { title?: string }>) => [
        change.change,
        change.to?.title ?? change.from?.title,
        change.fields,
      ]),
    ).toEqual([
      ["changed", "Clean", ["content"]],
      ["same", "Torque", []],
      ["added", "Pack", []],
      ["removed", "Paint", []],
    ]);

    // People who don't write instructions see that there is a draft, not
    // what it says.
    for (const url of [version, compare]) {
      expect((await s.request(s.viewer, "GET", url)).status).toBe(404);
    }
    expect((await s.ok(s.viewer, "GET", made.path)).draft.version).toBe(2);

    const both = await Promise.all([
      s.request(s.owner, "POST", `${version}/publish`, {}),
      s.request(s.owner, "POST", `${version}/publish`, {}),
    ]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    const versions = await db
      .select({
        version: workInstructionVersionTable.version,
        status: workInstructionVersionTable.status,
      })
      .from(workInstructionVersionTable)
      .where(eq(workInstructionVersionTable.instructionId, made.id))
      .orderBy(workInstructionVersionTable.version);
    expect(versions).toEqual([
      { version: 1, status: "archived" },
      { version: 2, status: "published" },
    ]);
    // An old version can be the start of the next one.
    const back = await s.ok(s.owner, "POST", `${made.path}/versions`, {
      fromVersionId: made.versionId,
    });
    expect(back.steps.map((step: { title: string }) => step.title)).toEqual([
      "Clean",
      "Torque",
      "Paint",
    ]);
    await s.ok(s.owner, "DELETE", `${made.path}/versions/${back.id}`);
  });

  it("archives, restores, deletes drafts and lists by state", async () => {
    const s = await instructionScene();
    const published = await s.instruction();
    const draft = await s.instruction([], {
      publish: false,
      name: "Draft one",
    });
    const names = async (query: string) =>
      (
        await s.ok(s.viewer, "GET", `${s.base}/instructions${query}`)
      ).instructions.map((row: { name: string }) => row.name);
    expect(await names("")).toEqual(["Draft one", "Fit the bracket"]);
    expect(await names("?status=draft")).toEqual(["Draft one"]);
    expect(await names("?q=wi-00001")).toEqual(["Fit the bracket"]);

    await s.ok(s.owner, "POST", `${published.path}/archive`);
    await s.ok(s.owner, "POST", `${published.path}/archive`);
    expect(await names("")).toEqual(["Draft one"]);
    expect(await names("?status=archived")).toEqual(["Fit the bracket"]);
    const edit = await s.request(s.owner, "PATCH", published.path, {
      name: "No",
    });
    expect(edit.status).toBe(409);
    const restored = await s.ok(s.owner, "POST", `${published.path}/restore`);
    expect(restored.status).toBe("published");

    await s.ok(s.owner, "DELETE", draft.path);
    expect((await s.request(s.owner, "GET", draft.path)).status).toBe(404);

    await settleAuditWrites();
    const audit = await db
      .select({
        action: auditLogTable.action,
        metadata: auditLogTable.metadata,
      })
      .from(auditLogTable)
      .where(eq(auditLogTable.workspaceId, s.workspaceId));
    const actions = audit.map((row) => row.action);
    for (const action of [
      "work_instruction.created",
      "work_instruction.published",
      "work_instruction.archived",
      "work_instruction.restored",
      "work_instruction.deleted",
    ]) {
      expect(actions).toContain(action);
    }
    expect(JSON.stringify(audit)).not.toContain("Fit the bracket");
  });

  it("pages through the list without losing or repeating one", async () => {
    const s = await instructionScene();
    for (const name of ["A", "B", "C"]) {
      await s.instruction([], { publish: false, name });
    }
    const first = await s.ok(s.viewer, "GET", `${s.base}/instructions?limit=2`);
    expect(first.total).toBe(3);
    const second = await s.ok(
      s.viewer,
      "GET",
      `${s.base}/instructions?limit=2&cursor=${first.nextCursor}`,
    );
    expect(second.nextCursor).toBeNull();
    expect(
      [...first.instructions, ...second.instructions].map(
        (row: { name: string }) => row.name,
      ),
    ).toEqual(["C", "B", "A"]);
  });
});

describe("files of a work instruction", () => {
  it("shows them in steps, guards them, and copies them with a duplicate", async () => {
    const s = await instructionScene();
    const made = await s.instruction([], { publish: false });
    const fileId = await s.file("work_instruction", made.id);
    const unused = await s.file("work_instruction", made.id, "unused.png");
    const draft = await s.ok(s.owner, "POST", `${made.version}/steps`, {
      title: "Look",
      media: [{ fileId, caption: "From the left" }, { fileId }],
    });
    expect(draft.steps[0].media).toMatchObject([
      { kind: "image", caption: "From the left", file: { id: fileId } },
    ]);
    const files = `/workspace/${s.workspaceId}/records/work_instruction/${made.id}/files`;
    const refused = await s.request(s.owner, "DELETE", `${files}/${fileId}`);
    expect(refused.status).toBe(409);
    expect(
      (await s.request(s.member, "DELETE", `${files}/${unused}`)).status,
    ).toBe(403);

    await s.ok(s.owner, "POST", `${made.version}/publish`, {});
    // Files no step shows go when a version is published.
    expect(
      (await s.ok(s.viewer, "GET", files)).files.map(
        (file: { id: string }) => file.id,
      ),
    ).toEqual([fileId]);

    const copy = await s.ok(s.owner, "POST", `${made.path}/duplicate`, {
      name: "Copy",
    });
    expect(copy).toMatchObject({ number: "WI-00002", status: "draft" });
    const copied = await s.ok(
      s.owner,
      "GET",
      `${s.base}/instructions/${copy.id}/versions/${copy.draft.id}`,
    );
    const own = copied.steps[0].media[0].file;
    expect(own.id).not.toBe(fileId);
    expect(own.recordId).toBe(copy.id);
    // Deleting the copy leaves the original's bytes alone.
    await s.ok(s.owner, "DELETE", `${s.base}/instructions/${copy.id}`);
    const bytes = await s.request(
      s.viewer,
      "GET",
      `/workspace/${s.workspaceId}/record-files/${fileId}`,
    );
    expect(bytes.status).toBe(200);
    // Another instruction's file can't be named.
    const other = await s.instruction([], { publish: false });
    const foreign = await s.request(s.owner, "POST", `${other.version}/steps`, {
      title: "Steal",
      media: [{ fileId }],
    });
    expect(foreign.status).toBe(400);
    const rows = await db
      .select({ id: recordAttachmentTable.id })
      .from(recordAttachmentTable)
      .where(
        and(
          eq(recordAttachmentTable.workspaceId, s.workspaceId),
          eq(recordAttachmentTable.recordId, copy.id),
        ),
      );
    expect(rows).toEqual([]);
  });

  it("prints the published version, and the draft for its writers", async () => {
    const s = await instructionScene();
    const made = await s.instruction([], { publish: false });
    const fileId = await s.file("work_instruction", made.id);
    await s.ok(s.owner, "POST", `${made.version}/steps`, {
      title: "Look",
      content: "1. one\n2. two",
      media: [{ fileId, caption: "Left" }],
      videoUrl: "https://vimeo.com/123",
      checkKind: "list",
      checkLabel: "Colour",
      options: ["Red", "Blue"],
    });
    const pdf = (key: string) =>
      `/workspace/${s.workspaceId}/records/work_instruction/${made.id}/pdf/${key}`;
    expect((await s.request(s.owner, "GET", pdf("instruction"))).status).toBe(
      409,
    );
    const draft = await s.request(s.owner, "GET", pdf("draft"));
    expect(draft.status, draft.text.slice(0, 300)).toBe(200);
    expect(draft.text.startsWith("%PDF")).toBe(true);
    expect((await s.request(s.member, "GET", pdf("draft"))).status).toBe(403);
    await s.ok(s.owner, "POST", `${made.version}/publish`, {});
    const sheet = await s.request(s.viewer, "GET", pdf("instruction"));
    expect(sheet.status).toBe(200);
  });
});

describe("who may do what", () => {
  it("lets readers read, writers write and nobody else in", async () => {
    const s = await instructionScene();
    const made = await s.instruction();
    const reads = [
      `${s.base}/instructions`,
      made.path,
      `${made.path}/versions/${made.versionId}`,
      `${made.path}/used-by`,
      `${made.path}/runs`,
    ];
    const writes: [string, string, unknown][] = [
      ["POST", `${s.base}/instructions`, { name: "Mine" }],
      ["PATCH", made.path, { name: "Mine" }],
      ["DELETE", made.path, undefined],
      ["POST", `${made.path}/archive`, undefined],
      ["POST", `${made.path}/restore`, undefined],
      ["POST", `${made.path}/duplicate`, {}],
      ["POST", `${made.path}/versions`, {}],
      ["POST", `${made.version}/steps`, { title: "Mine" }],
      ["POST", `${made.version}/publish`, {}],
    ];
    for (const person of [s.viewer, s.member]) {
      for (const url of reads) {
        expect((await s.request(person, "GET", url)).status, url).toBe(200);
      }
      for (const [method, url, body] of writes) {
        const res = await s.request(person, method, url, body);
        expect(res.status, `${method} ${url}`).toBe(403);
      }
    }
    for (const person of [s.guest, s.stranger]) {
      for (const url of reads) {
        const { status } = await s.request(person, "GET", url);
        expect([403, 404], url).toContain(status);
      }
      for (const [method, url, body] of writes) {
        const { status } = await s.request(person, method, url, body);
        expect([403, 404], `${method} ${url}`).toContain(status);
      }
    }
    // Another workspace's id under your own workspace is a missing one.
    const other = await instructionScene();
    const res = await s.request(
      other.owner,
      "GET",
      `${other.base}/instructions/${made.id}`,
    );
    expect(res.status).toBe(404);
  });

  it("answers APP_DISABLED while the Production app is off", async () => {
    const s = await instructionScene();
    const made = await s.instruction();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "production"));
    for (const url of [`${s.base}/instructions`, made.path]) {
      const res = await s.request(s.owner, "GET", url);
      expect(res.status).toBe(403);
      expect(res.text).toContain("APP_DISABLED");
    }
  });

  it("lists where it is used, without tasks of hidden projects", async () => {
    const s = await instructionScene();
    const made = await s.instruction();
    await db
      .update(itemMethodOperationTable)
      .set({ workInstructionId: made.id, workInstructionRequired: true })
      .where(eq(itemMethodOperationTable.id, s.routing[0]?.id ?? ""));
    const open = await s.task();
    const secret = await s.task(s.hidden.id, "Secret task");
    for (const id of [open, secret]) {
      await s.ok(s.owner, "PUT", `${s.base}/tasks/${id}`, {
        instructionId: made.id,
      });
    }
    const asOwner = await s.ok(s.owner, "GET", `${made.path}/used-by`);
    expect(asOwner.operations).toMatchObject([
      { name: "Cut", required: true, item: { number: "BRACKET" } },
    ]);
    expect(asOwner.tasks).toHaveLength(2);
    const asMember = await s.request(s.member, "GET", `${made.path}/used-by`);
    expect(asMember.json.tasks.map((task: { id: string }) => task.id)).toEqual([
      open,
    ]);
    expect(asMember.text).not.toContain("Secret task");
  });

  it("is found by number and by name, and keeps a history", async () => {
    const s = await instructionScene();
    const made = await s.instruction();
    const scan = await s.ok(
      s.viewer,
      "GET",
      `/workspace/${s.workspaceId}/scan/wi-00001`,
    );
    expect(JSON.stringify(scan)).toContain(made.id);
    const history = await s.ok(
      s.viewer,
      "GET",
      `/workspace/${s.workspaceId}/records/work_instruction/${made.id}/history`,
    );
    const text = JSON.stringify(history);
    expect(text).toContain("created");
    expect(text).toContain("version_published");
  });
});
