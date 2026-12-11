import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  recordAttachmentTable,
  workInstructionRunTable,
  workInstructionStepRecordTable,
  workInstructionStepTable,
  workInstructionTable,
  workInstructionTaskTable,
  workInstructionVersionTable,
} from "../../apps/api/src/database/schema";
import {
  startExportRunner,
  stopExportRunner,
} from "../../apps/api/src/task-export/runner";
import { settleWorkspaceRestores } from "../../apps/api/src/workspace-backup/restore/runs";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { drainExports } from "./helpers/task-exports";
import { instructionScene, PNG } from "./helpers/work-instructions";

// Work instructions through a workspace backup and back: everything written,
// every version, the pictures and who followed it, all under new ids.

let storageDir: string;

beforeEach(async () => {
  stopExportRunner();
  await resetTestDatabase();
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-instructions-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

afterAll(() => {
  startExportRunner();
});

it("keeps instructions, versions, steps, files and runs", async () => {
  const s = await instructionScene();
  const made = await s.instruction([{ title: "First" }], {
    publish: false,
  });
  const picture = await s.file("work_instruction", made.id);
  await s.ok(s.owner, "POST", `${made.version}/steps`, {
    title: "Photo of the weld",
    content: "Hold it **steady**",
    media: [{ fileId: picture, caption: "Like this" }],
    videoUrl: "https://vimeo.com/123456",
    checkKind: "photo",
    required: true,
  });
  await s.ok(s.owner, "POST", `${made.version}/publish`, { note: "First" });
  await s.ok(s.owner, "POST", `${made.path}/versions`, {});

  // A finished run with an answer and its photo.
  const kept = await s.task(s.project.id, "Kept");
  const follow = async (taskId: string) => {
    const url = `${s.base}/tasks/${taskId}`;
    await s.ok(s.owner, "PUT", url, { instructionId: made.id, required: true });
    const run = await s.ok(s.member, "POST", `${url}/runs`);
    const photo = await s.file("work_instruction_run", run.id);
    await s.ok(
      s.member,
      "POST",
      `${s.base}/runs/${run.id}/steps/${run.steps[1].id}`,
      { fileId: photo, note: "Looks good" },
    );
    await s.ok(s.member, "POST", `${s.base}/runs/${run.id}/finish`, {});
    return run.id as string;
  };
  await follow(kept);
  // A run for an operation, and one whose task is in the trash.
  const operation = await s.operation(made.versionId);
  await s.ok(s.member, "POST", `${s.base}/operations/${operation.id}/runs`, {});
  const trashed = await s.task(s.project.id, "Trashed");
  await follow(trashed);
  await s.ok(s.owner, "DELETE", `/task/${trashed}`);

  const { id } = await s.ok(s.owner, "POST", "/workspace-backup", {
    workspaceId: s.workspaceId,
    includeFiles: true,
  });
  await drainExports();
  mockAuthenticatedSession(s.owner);
  const download = await s.app.request(`/api/task-export/${id}/download`);
  expect(download.status, await download.clone().text()).toBe(200);
  const archive = Buffer.from(await download.arrayBuffer());

  mockAuthenticatedSession(s.owner);
  const started = await s.app.request(
    "/api/workspace-restore?fileName=backup.zip&dryRun=false&name=Restored",
    {
      method: "POST",
      body: archive,
      headers: { "Content-Type": "application/zip" },
    },
  );
  expect(started.status, await started.clone().text()).toBe(202);
  const { id: restoreId } = (await started.json()) as { id: string };
  await settleWorkspaceRestores();
  const restored = await s.ok(
    s.owner,
    "GET",
    `/workspace-restore/${restoreId}`,
  );
  expect(restored.status, JSON.stringify(restored)).toBe("completed");
  const workspaceId = restored.workspaceId as string;
  expect(workspaceId).not.toBe(s.workspaceId);

  const [instruction] = await db
    .select()
    .from(workInstructionTable)
    .where(eq(workInstructionTable.workspaceId, workspaceId));
  expect(instruction?.name).toBe("Fit the bracket");
  expect(instruction?.id).not.toBe(made.id);
  const versions = await db
    .select()
    .from(workInstructionVersionTable)
    .where(eq(workInstructionVersionTable.instructionId, instruction?.id ?? ""))
    .orderBy(workInstructionVersionTable.version);
  expect(versions.map(({ version, status }) => [version, status])).toEqual([
    [1, "published"],
    [2, "draft"],
  ]);
  expect(versions[0]?.note).toBe("First");

  const files = await db
    .select()
    .from(recordAttachmentTable)
    .where(eq(recordAttachmentTable.workspaceId, workspaceId));
  const mine = files.filter((file) => file.recordType === "work_instruction");
  expect(mine).toHaveLength(1);
  expect(mine[0]?.recordId).toBe(instruction?.id);
  for (const version of versions) {
    const steps = await db
      .select()
      .from(workInstructionStepTable)
      .where(eq(workInstructionStepTable.versionId, version.id))
      .orderBy(workInstructionStepTable.position);
    expect(steps.map((step) => step.title)).toEqual([
      "First",
      "Photo of the weld",
    ]);
    // The picture points at the copy in the new workspace.
    expect(steps[1]?.media).toEqual([
      expect.objectContaining({ fileId: mine[0]?.id, caption: "Like this" }),
    ]);
    expect(steps[1]).toMatchObject({
      content: "Hold it **steady**",
      videoUrl: "https://vimeo.com/123456",
      checkKind: "photo",
      required: true,
    });
  }

  const links = await db
    .select()
    .from(workInstructionTaskTable)
    .where(eq(workInstructionTaskTable.workspaceId, workspaceId));
  expect(links).toHaveLength(1);
  const runs = await db
    .select()
    .from(workInstructionRunTable)
    .where(eq(workInstructionRunTable.workspaceId, workspaceId));
  expect(runs).toHaveLength(2);
  const finished = runs.find((run) => run.taskId);
  const open = runs.find((run) => run.operationId);
  expect(finished?.finishedAt).not.toBeNull();
  expect(finished?.versionId).toBe(versions[0]?.id);
  expect(open?.finishedAt).toBeNull();

  const answers = await db
    .select()
    .from(workInstructionStepRecordTable)
    .where(eq(workInstructionStepRecordTable.workspaceId, workspaceId));
  expect(answers).toHaveLength(1);
  const photo = files.find((file) => file.id === answers[0]?.answer?.fileId);
  expect(photo).toMatchObject({
    recordType: "work_instruction_run",
    recordId: finished?.id,
  });
  expect(answers[0]?.note).toBe("Looks good");

  // It opens in the new workspace, pictures included.
  const shown = await s.ok(
    s.owner,
    "GET",
    `/work-instructions/${workspaceId}/runs/${finished?.id}`,
  );
  expect(shown.steps[1].record.photo.id).toBe(photo?.id);
  mockAuthenticatedSession(s.owner);
  const bytes = await s.app.request(
    `/api/workspace/${workspaceId}/record-files/${mine[0]?.id}`,
  );
  expect(bytes.status).toBe(200);
  expect(Buffer.from(await bytes.arrayBuffer()).equals(PNG)).toBe(true);
});
