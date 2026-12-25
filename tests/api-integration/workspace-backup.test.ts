import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, inArray, ne } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  siteTable,
  supplierBillLineTable,
  supplierBillTable,
  supplierReturnTable,
  supplierTable,
} from "../../apps/api/src/database/schema";
import {
  startExportRunner,
  stopExportRunner,
} from "../../apps/api/src/task-export/runner";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
} from "../../apps/api/src/workspace-backup/format";
import { NEWER_BACKUP } from "../../apps/api/src/workspace-backup/restore/archive";
import { settleWorkspaceRestores } from "../../apps/api/src/workspace-backup/restore/runs";
import { broadcastToUser } from "../../apps/api/src/ws";
import { buildZip } from "../api/page-import/zip-fixture";
import { readZip } from "../api/task-export/helpers/read-zip";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { drainExports, exportScene } from "./helpers/task-exports";

// Workspace backup and restore, end to end: owner-only backups on the
// export queue, what an archive holds (and never holds), and restores that
// always make a new workspace with new ids.

vi.mock("../../apps/api/src/ws", async (load) => ({
  ...(await load<typeof import("../../apps/api/src/ws")>()),
  broadcastToUser: vi.fn(),
}));

type Scene = Awaited<ReturnType<typeof exportScene>>;
type User = Scene["owner"];

type RestoreJson = {
  id: string;
  dryRun: boolean;
  status: "running" | "completed" | "failed";
  error: string | null;
  workspaceId: string | null;
  report: {
    rows: { total: number; restored: number; skipped: number };
    people: { total: number; joined: number; notJoined: number };
  } | null;
};

let storageDir: string;

beforeEach(async () => {
  stopExportRunner();
  await resetTestDatabase();
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-workspace-backup-"));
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

async function scene() {
  const s = await exportScene();
  const owner = s.owner;
  await s.createTask({ title: "Calibrate the press" });
  await s.createTask({
    title: "Replace the belt",
    projectId: s.api.project.id,
  });
  return { s, owner };
}

async function backUp(s: Scene, user: User) {
  const started = await s.as(user)("POST", "/workspace-backup", {
    workspaceId: s.workspaceId,
    includeFiles: true,
  });
  expect(started.status, await started.clone().text()).toBe(200);
  const { id } = (await started.json()) as { id: string };
  await drainExports();
  return { id, archive: await s.download(user, id) };
}

async function restore(
  s: Scene,
  user: User,
  archive: Buffer,
  query: Record<string, string>,
): Promise<RestoreJson> {
  const params = new URLSearchParams({ fileName: "backup.zip", ...query });
  // The archive is the raw body, as the web sends it.
  mockAuthenticatedSession(user);
  const started = await s.app.request(`/api/workspace-restore?${params}`, {
    method: "POST",
    body: archive,
    headers: { "Content-Type": "application/zip" },
  });
  expect(started.status, await started.clone().text()).toBe(202);
  const run = (await started.json()) as RestoreJson;
  await settleWorkspaceRestores();
  return s.ok<RestoreJson>(user, "GET", `/workspace-restore/${run.id}`);
}

describe("workspace backups", () => {
  it("are for workspace owners only", async () => {
    const { s } = await scene();
    for (const user of [s.ada, s.mia, s.vic, s.outsider]) {
      const response = await s.as(user)("POST", "/workspace-backup", {
        workspaceId: s.workspaceId,
      });
      expect(response.status).toBeGreaterThanOrEqual(403);
      const list = await s.as(user)(
        "GET",
        `/workspace-backup?workspaceId=${s.workspaceId}`,
      );
      expect(list.status).toBeGreaterThanOrEqual(403);
    }
  });

  it("hides a backup from everyone but owners, even admins with all exports", async () => {
    const { s, owner } = await scene();
    const { id } = await backUp(s, owner);
    const download = await s.as(s.ada)("GET", `/task-export/${id}/download`);
    expect(download.status).toBe(404);
    const all = await s.ok<{ items: { id: string }[] }>(
      s.ada,
      "GET",
      `/task-export?workspaceId=${s.workspaceId}&scope=all`,
    );
    expect(all.items.map((item) => item.id)).not.toContain(id);
    const mine = await s.ok<{ items: { id: string }[] }>(
      owner,
      "GET",
      `/workspace-backup?workspaceId=${s.workspaceId}`,
    );
    expect(mine.items.map((item) => item.id)).toContain(id);
  });

  it("holds the workspace's records and no accounts, sessions or keys", async () => {
    const { s, owner } = await scene();
    await db.insert(schema.sessionTable).values({
      id: "session-secret-row",
      userId: owner.id,
      token: "session-token-must-not-leak",
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const { archive } = await backUp(s, owner);
    const entries = new Map(
      readZip(archive).map((entry) => [entry.name, entry.data]),
    );
    const manifest = JSON.parse(
      entries.get("manifest.json")?.toString("utf8") ?? "{}",
    );
    expect(manifest.format).toBe(BACKUP_FORMAT);
    // Nothing in it an older Margaya would read wrong.
    expect(manifest.version).toBe(1);
    const names = [...entries.keys()];
    expect(names.some((name) => name.startsWith("data/task/"))).toBe(true);
    for (const forbidden of ["user", "session", "account", "apikey"]) {
      expect(names.some((name) => name.startsWith(`data/${forbidden}/`))).toBe(
        false,
      );
    }
    const text = [...entries.values()]
      .map((data) => data.toString("utf8"))
      .join("\n");
    expect(text).not.toContain("session-token-must-not-leak");
  });

  it("leaves out someone else's private page with its canvas, files and threads", async () => {
    const { s, owner } = await scene();
    const projectId = s.web.project.id;
    const [board] = await db
      .insert(schema.whiteboardTable)
      .values({ workspaceId: s.workspaceId, projectId, title: "Mia's canvas" })
      .returning({ id: schema.whiteboardTable.id });
    const [page] = await db
      .insert(schema.pageTable)
      .values({
        workspaceId: s.workspaceId,
        projectId,
        title: "Mia's private notes",
        access: "private",
        ownerId: s.mia.id,
        canvasWhiteboardId: board?.id,
      })
      .returning({ id: schema.pageTable.id });
    const [open] = await db
      .insert(schema.pageTable)
      .values({
        workspaceId: s.workspaceId,
        projectId,
        title: "Shift handover",
      })
      .returning({ id: schema.pageTable.id });
    const pageId = page?.id as string;
    await db.insert(schema.assetTable).values([
      {
        workspaceId: s.workspaceId,
        projectId,
        pageId,
        objectKey: "private-page-file",
        filename: "private-scan.png",
        mimeType: "image/png",
        size: 4,
      },
      {
        workspaceId: s.workspaceId,
        projectId,
        pageId: open?.id,
        objectKey: "open-page-file",
        filename: "handover.png",
        mimeType: "image/png",
        size: 4,
      },
    ]);
    await db.insert(schema.commentThreadTable).values([
      { pageId, createdById: s.mia.id },
      { whiteboardId: board?.id, createdById: s.mia.id },
    ]);
    const { archive } = await backUp(s, owner);
    const entries = readZip(archive);
    const names = entries.map((entry) => entry.name);
    const text = entries.map((entry) => entry.data.toString("utf8")).join("\n");
    expect(text).not.toContain(pageId);
    expect(text).not.toContain(board?.id as string);
    expect(text).not.toContain("private-scan.png");
    expect(text).toContain(open?.id as string);
    expect(text).toContain("handover.png");
    expect(names.some((name) => name.startsWith("data/comment_thread/"))).toBe(
      false,
    );
  });

  it("refuses API keys, even an owner's", async () => {
    const { s, owner } = await scene();
    const { id } = await backUp(s, owner);
    const key = await createApiKey(owner);
    mockAnonymousSession();
    const started = await s.app.request("/api/workspace-backup", {
      method: "POST",
      headers: { ...key.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId: s.workspaceId }),
    });
    expect(started.status).toBe(403);
    const download = await s.app.request(`/api/task-export/${id}/download`, {
      headers: key.headers,
    });
    expect(download.status).toBe(404);
  });
});

describe("workspace restore", () => {
  it("checks a backup without writing anything", async () => {
    const { s, owner } = await scene();
    const { archive } = await backUp(s, owner);
    const before = await db.select().from(schema.workspaceTable);
    const run = await restore(s, owner, archive, { dryRun: "true" });
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run.report?.rows.total).toBeGreaterThan(0);
    expect(run.workspaceId).toBeNull();
    const after = await db.select().from(schema.workspaceTable);
    expect(after.length).toBe(before.length);
  });

  it("restores into a new workspace with new ids, owned by the restorer", async () => {
    const { s, owner } = await scene();
    const { archive } = await backUp(s, owner);
    const run = await restore(s, owner, archive, {
      dryRun: "false",
      name: "Plant copy",
    });
    expect(run.status, run.error ?? "").toBe("completed");
    const newId = run.workspaceId;
    expect(newId).toBeTruthy();
    expect(newId).not.toBe(s.workspaceId);

    const [created] = await db
      .select()
      .from(schema.workspaceTable)
      .where(eq(schema.workspaceTable.id, newId as string));
    expect(created?.name).toBe("Plant copy");

    const members = await db
      .select()
      .from(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.workspaceId, newId as string));
    expect(members.map((member) => member.userId)).toEqual([owner.id]);
    expect(members[0]?.role).toContain("owner");
    // Their open tabs learn of it: the workspace list reloads.
    expect(broadcastToUser).toHaveBeenCalledWith(owner.id, {
      type: "WORKSPACE_UPDATED",
      workspaceId: newId,
    });

    const projects = await db
      .select()
      .from(schema.projectTable)
      .where(eq(schema.projectTable.workspaceId, newId as string));
    const oldProjects = await db
      .select({ id: schema.projectTable.id })
      .from(schema.projectTable)
      .where(eq(schema.projectTable.workspaceId, s.workspaceId));
    expect(projects.length).toBe(oldProjects.length);
    const oldIds = new Set(oldProjects.map((project) => project.id));
    for (const project of projects) {
      expect(oldIds.has(project.id)).toBe(false);
      expect(project.isPublic).toBe(false);
    }
    const tasks = await db
      .select({ title: schema.taskTable.title })
      .from(schema.taskTable)
      .where(
        inArray(
          schema.taskTable.projectId,
          projects.map((project) => project.id),
        ),
      );
    expect(tasks.map((task) => task.title).sort()).toEqual([
      "Calibrate the press",
      "Replace the belt",
    ]);

    // The original workspace is untouched.
    const originals = await db
      .select({ id: schema.taskTable.id })
      .from(schema.taskTable)
      .where(inArray(schema.taskTable.projectId, [...oldIds]));
    expect(originals.length).toBe(2);
  });

  it("brings nobody else along for a member restoring a backup", async () => {
    const { s, owner } = await scene();
    const { archive } = await backUp(s, owner);
    const run = await restore(s, s.mia, archive, { dryRun: "false" });
    expect(run.status, run.error ?? "").toBe("completed");
    const members = await db
      .select({ userId: schema.workspaceUserTable.userId })
      .from(schema.workspaceUserTable)
      .where(
        and(
          eq(schema.workspaceUserTable.workspaceId, run.workspaceId as string),
          ne(schema.workspaceUserTable.userId, s.mia.id),
        ),
      );
    expect(members).toEqual([]);
  });

  it("brings a supplier's credit back as a credit, for servers that know them", async () => {
    const { s, owner } = await scene();
    const { workspaceId } = s;
    const [supplier] = await db
      .insert(supplierTable)
      .values({ workspaceId, number: "SU-1", name: "Acme", currency: "USD" })
      .returning();
    const [site] = await db
      .insert(siteTable)
      .values({ workspaceId, code: "MAIN", name: "Main" })
      .returning();
    const supplierId = supplier?.id ?? "";
    const [sentBack] = await db
      .insert(supplierReturnTable)
      .values({
        workspaceId,
        number: "RTS-1",
        supplierId,
        siteId: site?.id ?? "",
        status: "shipped",
      })
      .returning();
    const document = {
      workspaceId,
      supplierId,
      billDate: "2026-12-01",
      currency: "USD",
      status: "approved" as const,
    };
    const [bill] = await db
      .insert(supplierBillTable)
      .values({ ...document, number: "BILL-1", total: "60" })
      .returning();
    const [credit] = await db
      .insert(supplierBillTable)
      .values({
        ...document,
        number: "SCR-1",
        kind: "credit",
        creditedBillId: bill?.id,
        supplierReturnId: sentBack?.id,
        total: "10",
      })
      .returning();
    await db.insert(supplierBillLineTable).values({
      workspaceId,
      billId: credit?.id ?? "",
      description: "Bolts",
      quantity: "2",
      unitPrice: "5",
      amount: "10",
      creditReason: "returned",
    });

    const { archive } = await backUp(s, owner);
    const manifest = JSON.parse(
      readZip(archive)
        .find((entry) => entry.name === "manifest.json")
        ?.data.toString("utf8") ?? "{}",
    );
    expect(manifest.version).toBe(2);
    const run = await restore(s, owner, archive, { dryRun: "false" });
    expect(run.status, run.error ?? "").toBe("completed");
    const rows = await db
      .select()
      .from(supplierBillTable)
      .where(eq(supplierBillTable.workspaceId, run.workspaceId ?? ""));
    const restored = rows.find((row) => row.number === "SCR-1");
    const restoredBill = rows.find((row) => row.number === "BILL-1");
    expect(restoredBill?.kind).toBe("bill");
    expect(restored).toMatchObject({
      kind: "credit",
      creditedBillId: restoredBill?.id,
    });
    const [link] = await db
      .select()
      .from(supplierReturnTable)
      .where(eq(supplierReturnTable.id, restored?.supplierReturnId ?? ""));
    expect(link).toMatchObject({
      number: "RTS-1",
      workspaceId: run.workspaceId,
    });
    const [line] = await db
      .select()
      .from(supplierBillLineTable)
      .where(eq(supplierBillLineTable.billId, restored?.id ?? ""));
    expect(line?.creditReason).toBe("returned");
  });

  it("refuses a backup made by a newer version", async () => {
    const { s, owner } = await scene();
    const archive = buildZip([
      {
        name: "manifest.json",
        data: JSON.stringify({
          format: BACKUP_FORMAT,
          version: BACKUP_VERSION + 1,
        }),
      },
    ]);
    const run = await restore(s, owner, archive, { dryRun: "true" });
    expect(run.status).toBe("failed");
    expect(run.error).toBe(NEWER_BACKUP);
  });

  it("refuses a file that is not a backup", async () => {
    const { s, owner } = await scene();
    const run = await restore(
      s,
      owner,
      buildZip([{ name: "notes.txt", data: "hello" }]),
      { dryRun: "true" },
    );
    expect(run.status).toBe("failed");
  });

  it("shows a run only to the person who started it", async () => {
    const { s, owner } = await scene();
    const { archive } = await backUp(s, owner);
    const run = await restore(s, owner, archive, { dryRun: "true" });
    const other = await s.as(s.ada)("GET", `/workspace-restore/${run.id}`);
    expect(other.status).toBe(404);
  });
});
