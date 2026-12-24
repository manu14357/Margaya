import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import { mayReadCopy } from "../../apps/api/src/controlled-document/body";
import { promoteDueRevisions } from "../../apps/api/src/controlled-document/service";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  controlledDocumentRevisionTable,
  inspectionLotTable,
  inventoryDocumentLineTable,
  inventoryLocationTable,
  notificationTable,
  pageTable,
  pageVersionTable,
  projectMemberTable,
  projectTable,
  purchaseOrderTable,
  recordAttachmentTable,
  registerItemTable,
  riskTable,
  shareLinkTable,
  siteTable,
  supplierCarTable,
  taskTable,
  userTable,
  workInstructionTable,
  workOrderTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { publishEvent } from "../../apps/api/src/events";
import { claimDueReviews } from "../../apps/api/src/risk/service";
import { putPrivateObject } from "../../apps/api/src/storage/s3";
import { createApiKey } from "./helpers/api-keys";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import {
  type Json,
  purchasingScene,
  tokenOf,
  type User,
} from "./helpers/purchasing";

// Quality II records through the HTTP API: controlled
// documents with approval and readers, risks and FMEAs, corrective action
// requests with the supplier's page, the scorecard, control charts and what
// a failed calibration puts in doubt.

vi.mock("../../apps/api/src/events", async (original) => {
  const real = await original<typeof import("../../apps/api/src/events")>();
  return { ...real, publishEvent: vi.fn(real.publishEvent) };
});

beforeEach(async () => {
  await resetTestDatabase();
  vi.mocked(publishEvent).mockClear();
});

const DAY = 86_400_000;
const dayOf = (offset = 0) =>
  new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

async function scene(apps = ["items", "purchasing", "inventory", "quality"]) {
  const s = await purchasingScene({ apps });
  const { workspaceId } = s;
  const { project } = await createProjectFixture({ workspaceId });
  const projectId = project?.id ?? "";
  const w = `/quality/workspace/${workspaceId}`;
  const status = async (
    as: User | null,
    method: string,
    path: string,
    body?: unknown,
  ) => (await s.request(as, method, path, body)).status;
  /** Only `insiders` (and nobody else but the owner) see the project. */
  const restrict = async (insiders: User[] = [s.owner]) => {
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, projectId));
    await db.insert(projectMemberTable).values(
      insiders.map(({ id }) => ({
        projectId,
        userId: id,
        role: "member" as const,
      })),
    );
  };
  const switchOff = (appKey: string) =>
    db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, workspaceId),
          eq(workspaceAppTable.appKey, appKey),
        ),
      );
  const page = async (inProject = false) => {
    const [row] = await db
      .insert(pageTable)
      .values({
        workspaceId,
        title: "Cleaning steps",
        ownerId: s.owner.id,
        ...(inProject ? { projectId } : {}),
      })
      .returning();
    return row?.id ?? "";
  };
  return { ...s, projectId, w, status, restrict, switchOff, page };
}

const eventsNamed = (name: string) =>
  vi
    .mocked(publishEvent)
    .mock.calls.filter(([called]) => called === name)
    .map(([, data]) => data as Json);

describe("controlled documents", () => {
  async function released() {
    const s = await scene();
    const made = await s.ok(s.member, "POST", `${s.w}/controlled-documents`, {
      title: "Cleaning procedure",
      kind: "procedure",
      bodyPageId: await s.page(),
    });
    const path = `/quality/controlled-document/${made.id}`;
    const first = `${path}/revisions/${made.revisions[0].id}`;
    await s.ok(s.member, "POST", `${first}/submit`);
    const inForce = await s.ok(s.owner, "POST", `${first}/approve`, {});
    return { ...s, path, first, made, inForce };
  }

  it("goes from draft through review into force, by the right people", async () => {
    const s = await scene();
    const list = `${s.w}/controlled-documents`;
    expect(await s.status(s.viewer, "POST", list, { title: "No" })).toBe(403);
    const made = await s.ok(s.member, "POST", list, { title: "Cleaning" });
    expect(made.number).toMatch(/^DOC-/);
    expect(made).toMatchObject({ state: "draft", effective: null });
    const path = `/quality/controlled-document/${made.id}`;
    const draft = `${path}/revisions/${made.revisions[0].id}`;

    // Nothing to approve without a body.
    expect(await s.status(s.member, "POST", `${draft}/submit`)).toBe(409);
    await s.ok(s.member, "PATCH", draft, {
      bodyPageId: await s.page(),
      changeSummary: "First issue",
    });
    await s.ok(s.member, "POST", `${draft}/submit`);
    expect(
      await s.status(s.member, "PATCH", draft, { changeSummary: "Late" }),
    ).toBe(409);
    expect(await s.status(s.member, "POST", `${draft}/approve`, {})).toBe(403);

    const back = await s.ok(s.owner, "POST", `${draft}/send-back`, {
      note: "Add the rinse step",
    });
    expect(back.revisions[0]).toMatchObject({
      status: "draft",
      reviewNote: "Add the rinse step",
    });
    await s.ok(s.member, "POST", `${draft}/submit`);
    expect(
      await s.status(s.owner, "POST", `${draft}/approve`, {
        effectiveFrom: dayOf(-3),
      }),
    ).toBe(400);
    const done = await s.ok(s.owner, "POST", `${draft}/approve`, {});
    expect(done).toMatchObject({
      state: "effective",
      effective: { revision: 1 },
      pending: null,
    });
    // Released documents stay: no deleting, and no approving twice.
    expect(await s.status(s.owner, "DELETE", path)).toBe(409);
    expect(await s.status(s.owner, "POST", `${draft}/approve`, {})).toBe(409);

    await settleAuditWrites();
    const audited = await db
      .select({ action: auditLogTable.action })
      .from(auditLogTable)
      .where(eq(auditLogTable.workspaceId, s.workspaceId));
    expect(audited.map(({ action }) => action)).toContain(
      "quality.document_revision_approved",
    );
    expect(await s.status(s.stranger, "GET", path)).toBe(404);
    await s.switchOff("quality");
    expect(await s.status(s.owner, "GET", path)).toBe(403);
  });

  it("puts a later revision in force on its day and asks readers again", async () => {
    const s = await released();
    await s.ok(s.member, "PUT", `${s.path}/readers`, {
      userIds: [s.viewer.id],
    });
    const asked = async () =>
      (
        await db
          .select({ id: notificationTable.id })
          .from(notificationTable)
          .where(eq(notificationTable.userId, s.viewer.id))
      ).length;
    await expect.poll(asked).toBe(1);
    const toRead = `${s.w}/controlled-documents?toRead=true`;
    expect((await s.ok(s.viewer, "GET", toRead)).documents).toHaveLength(1);
    const read = { revisionId: s.inForce.effective.revisionId };
    // Only the people asked can confirm.
    expect(
      await s.status(s.member, "POST", `${s.path}/acknowledge`, read),
    ).toBe(409);
    const confirmed = await s.ok(
      s.viewer,
      "POST",
      `${s.path}/acknowledge`,
      read,
    );
    expect(confirmed).toMatchObject({
      mustRead: false,
      readers: { assigned: 1, acknowledged: 1 },
    });
    expect((await s.ok(s.viewer, "GET", toRead)).documents).toHaveLength(0);

    const started = await s.ok(s.member, "POST", `${s.path}/revisions`);
    const next = started.revisions[0];
    expect(next).toMatchObject({ revision: 2, status: "draft" });
    // One revision is worked on at a time.
    expect(await s.status(s.member, "POST", `${s.path}/revisions`)).toBe(409);
    const nextPath = `${s.path}/revisions/${next.id}`;
    await s.ok(s.member, "POST", `${nextPath}/submit`);
    const planned = await s.ok(s.owner, "POST", `${nextPath}/approve`, {
      effectiveFrom: dayOf(30),
    });
    expect(planned).toMatchObject({
      effective: { revision: 1 },
      pending: { revision: 2, status: "approved" },
    });
    expect(await promoteDueRevisions()).toBe(0);
    await db
      .update(controlledDocumentRevisionTable)
      .set({ effectiveFrom: dayOf(-1) })
      .where(eq(controlledDocumentRevisionTable.id, next.id));
    expect(await promoteDueRevisions()).toBe(1);
    expect(await promoteDueRevisions()).toBe(0);
    const now = await s.ok(s.viewer, "GET", s.path);
    expect(now).toMatchObject({
      effective: { revision: 2 },
      mustRead: true,
      readers: { assigned: 1, acknowledged: 0 },
    });
    await expect.poll(asked).toBe(2);

    expect(await s.status(s.member, "POST", `${s.path}/retire`, {})).toBe(403);
    const retired = await s.ok(s.owner, "POST", `${s.path}/retire`, {});
    expect(retired).toMatchObject({ state: "retired", effective: null });
    // A new revision brings it back.
    await s.ok(s.member, "POST", `${s.path}/revisions`);
  });

  it("needs a second person to approve, never an API key", async () => {
    const s = await scene();
    const admin = await addWorkspaceMember(s.workspaceId, "admin");
    const made = await s.ok(s.owner, "POST", `${s.w}/controlled-documents`, {
      title: "Own work",
      bodyPageId: await s.page(),
    });
    const path = `/quality/controlled-document/${made.id}`;
    const draft = `${path}/revisions/${made.revisions[0].id}`;
    await s.ok(s.member, "POST", `${draft}/submit`);
    const own = async (as: User) =>
      (await s.ok(as, "GET", path)).revisions[0].own;
    expect([await own(s.owner), await own(s.member), await own(admin)]).toEqual(
      [true, true, false],
    );
    // The owner started it, so someone else has to release it.
    const refused = await s.request(s.owner, "POST", `${draft}/approve`, {});
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("Ask someone else");
    const key = await createApiKey(admin);
    const byKey = await s.request(
      null,
      "POST",
      `${draft}/approve`,
      {},
      key.headers,
    );
    expect(byKey.status).toBe(403);
    expect(byKey.text).toContain("A user session is required");
    expect((await s.ok(admin, "GET", path)).state).toBe("draft");
    await s.ok(admin, "POST", `${draft}/approve`, {});

    // Sending someone else's draft for review counts too.
    const next = (await s.ok(s.member, "POST", `${path}/revisions`))
      .revisions[0];
    const second = `${path}/revisions/${next.id}`;
    await s.ok(admin, "POST", `${second}/submit`);
    expect(await s.status(admin, "POST", `${second}/approve`, {})).toBe(403);
    await s.ok(s.owner, "POST", `${second}/approve`, {});
  });

  it("lets nobody approve what they changed since the draft was started", async () => {
    const s = await scene();
    const pageId = await s.page();
    const admins: User[] = [];
    for (let i = 0; i < 5; i++) {
      admins.push(await addWorkspaceMember(s.workspaceId, "admin"));
    }
    const [summary, title, typist, before, looked] = admins as [
      User,
      User,
      User,
      User,
      User,
    ];
    const typed = (user: User, at: Date) =>
      db.insert(pageVersionTable).values({
        pageId,
        workspaceId: s.workspaceId,
        // Saved by someone else, with what this person typed in it.
        ownerId: s.member.id,
        contributorIds: [s.member.id, user.id],
        contentJson: {},
        lastSavedAt: at,
      });
    await typed(before, new Date(Date.now() - DAY));
    const made = await s.ok(s.member, "POST", `${s.w}/controlled-documents`, {
      title: "Cleaning",
      bodyPageId: pageId,
    });
    const path = `/quality/controlled-document/${made.id}`;
    const draft = `${path}/revisions/${made.revisions[0].id}`;
    await s.ok(summary, "PATCH", draft, { changeSummary: "New rinse step" });
    await s.ok(title, "PATCH", path, { title: "Cleaning the press" });
    await typed(typist, new Date());
    // Saving the same again changes nothing, and so counts for nothing.
    await s.ok(looked, "PATCH", draft, { changeSummary: "New rinse step" });
    await s.ok(looked, "PATCH", path, { kind: "policy" });
    await s.ok(s.member, "POST", `${draft}/submit`);
    for (const [name, user, own] of [
      ["summary", summary, true],
      ["title", title, true],
      ["page", typist, true],
      ["page before the draft", before, false],
      ["nothing in the text", looked, false],
    ] as const) {
      const seen = await s.ok(user, "GET", path);
      expect([name, seen.revisions[0].own]).toEqual([name, own]);
      if (!own) continue;
      const refused = await s.request(user, "POST", `${draft}/approve`, {});
      expect([name, refused.status]).toEqual([name, 403]);
      expect(refused.text).toContain("Ask someone else");
    }
    expect((await s.ok(looked, "GET", path)).state).toBe("draft");
    await s.ok(looked, "POST", `${draft}/approve`, {});

    // Changing one draft says nothing about the next.
    const next = (await s.ok(s.member, "POST", `${path}/revisions`))
      .revisions[0];
    const second = `${path}/revisions/${next.id}`;
    await s.ok(s.member, "POST", `${second}/submit`);
    expect((await s.ok(summary, "GET", path)).revisions[0].own).toBe(false);
    await s.ok(summary, "POST", `${second}/approve`, {});
  });

  it("keeps the page as it was approved, for the people who may see it", async () => {
    const s = await scene();
    const pageId = await s.page(true);
    const write = (contentMarkdown: string) =>
      db
        .update(pageTable)
        .set({ contentMarkdown, title: contentMarkdown })
        .where(eq(pageTable.id, pageId));
    await write("Rinse twice");
    const made = await s.ok(s.member, "POST", `${s.w}/controlled-documents`, {
      title: "Rinsing",
      bodyPageId: pageId,
    });
    const path = `/quality/controlled-document/${made.id}`;
    const first = `${path}/revisions/${made.revisions[0].id}`;
    expect(await s.status(s.owner, "GET", `${first}/text`)).toBe(404);
    await s.ok(s.member, "POST", `${first}/submit`);
    const done = await s.ok(s.owner, "POST", `${first}/approve`, {});
    expect(done.revisions[0].body).toMatchObject({
      kind: "page",
      name: "Rinse twice",
      copied: true,
    });
    const approved = await s.ok(s.viewer, "GET", `${first}/text`);
    expect(approved.markdown).toBe("Rinse twice");
    expect(approved.hash).toMatch(/^[0-9a-f]{64}$/);

    await write("Rinse once");
    expect(await s.ok(s.viewer, "GET", `${first}/text`)).toEqual(approved);
    const seen = await s.ok(s.viewer, "GET", path);
    expect(JSON.stringify(seen)).not.toContain("Rinse once");

    await s.restrict();
    expect(await s.status(s.viewer, "GET", `${first}/text`)).toBe(404);
    const hidden = await s.request(s.viewer, "GET", path);
    expect(hidden.text).not.toContain("Rinse");
    await db.delete(pageTable).where(eq(pageTable.id, pageId));
    expect(await s.ok(s.owner, "GET", `${first}/text`)).toEqual(approved);
  });

  it("keeps the approved text closed after its restricted project is gone", async () => {
    const s = await scene();
    const admin = await addWorkspaceMember(s.workspaceId, "admin");
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    const read = { hidden: 404, shown: 200 } as const;
    // Whether the project was restricted at approval, and then.
    for (const [before, after, viewer] of [
      ["open", "open", "shown"],
      ["open", "restricted", "hidden"],
      ["restricted", "restricted", "hidden"],
      ["restricted", "open", "shown"],
    ] as const) {
      const { project } = await createProjectFixture({
        workspaceId: s.workspaceId,
      });
      const id = project?.id ?? "";
      const show = (visibility: string) =>
        s.ok(s.owner, "PUT", `/project/${id}/access/visibility`, {
          visibility,
        });
      if (before === "restricted") await show(before);
      const [page] = await db
        .insert(pageTable)
        .values({
          workspaceId: s.workspaceId,
          projectId: id,
          title: "Vault steps",
          contentMarkdown: "Turn twice",
          ownerId: s.owner.id,
        })
        .returning();
      const made = await s.ok(s.owner, "POST", `${s.w}/controlled-documents`, {
        title: `Opening ${before} ${after}`,
        bodyPageId: page?.id,
      });
      const path = `/quality/controlled-document/${made.id}`;
      const first = `${path}/revisions/${made.revisions[0].id}`;
      await s.ok(s.owner, "POST", `${first}/submit`);
      await s.ok(admin, "POST", `${first}/approve`, {});
      if (after !== before) await show(after);
      const name = `${before}, then ${after}`;
      expect(await s.status(s.viewer, "GET", `${first}/text`), name).toBe(
        read[viewer],
      );
      await db.delete(projectTable).where(eq(projectTable.id, id));
      expect(await s.status(s.viewer, "GET", `${first}/text`), name).toBe(
        read[viewer],
      );
      const seen = await s.request(s.viewer, "GET", path);
      expect(seen.text.includes("Vault steps"), name).toBe(viewer === "shown");
      // A guest could see neither project, whatever the project was.
      const [row] = await db
        .select()
        .from(controlledDocumentRevisionTable)
        .where(eq(controlledDocumentRevisionTable.documentId, made.id));
      if (!row) throw new Error("no revision");
      expect(row.bodyProjectId, name).toBeNull();
      const who = { hiddenProjectIds: [] };
      expect(mayReadCopy(row, { ...who, guest: true }), name).toBe(false);
      expect(mayReadCopy(row, { ...who, limited: true }), name).toBe(false);
      expect(
        mayReadCopy(row, { ...who, guest: true, mayApprove: true }),
        name,
      ).toBe(true);
      expect(await s.status(guest, "GET", `${first}/text`), name).not.toBe(200);
      // People who may approve still read what was approved.
      const kept = await s.ok(admin, "GET", `${first}/text`);
      expect(kept.markdown, name).toBe("Turn twice");
    }
  });

  it("keeps who read it after their account is gone", async () => {
    const s = await released();
    await s.ok(s.owner, "PUT", `${s.path}/readers`, {
      userIds: [s.viewer.id, s.member.id],
    });
    const [reader] = await db
      .select({ name: userTable.name })
      .from(userTable)
      .where(eq(userTable.id, s.viewer.id));
    await s.ok(s.viewer, "POST", `${s.path}/acknowledge`, {
      revisionId: s.made.revisions[0].id,
    });
    expect((await s.ok(s.owner, "GET", s.path)).formerReaders).toEqual([]);
    await db.delete(userTable).where(eq(userTable.id, s.viewer.id));
    const after = await s.ok(s.owner, "GET", s.path);
    expect(after.assignees.map((row: Json) => row.id)).toEqual([s.member.id]);
    expect(after.formerReaders).toEqual([
      { name: reader?.name, acknowledgedAt: expect.any(String) },
    ]);
  });

  it("keeps the file of a revision that left draft", async () => {
    const storageDir = await mkdtemp(join(tmpdir(), "margaya-documents-"));
    vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
    vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
    vi.stubEnv("S3_ENDPOINT", "");
    vi.stubEnv("S3_BUCKET", "");
    try {
      const s = await scene();
      const made = await s.ok(s.member, "POST", `${s.w}/controlled-documents`, {
        title: "Drawing rules",
      });
      const attach = async (name: string) => {
        const objectKey = `test/${name}`;
        const bytes = new TextEncoder().encode(name);
        await putPrivateObject(objectKey, bytes, "application/pdf");
        const [row] = await db
          .insert(recordAttachmentTable)
          .values({
            workspaceId: s.workspaceId,
            recordType: "controlled_document",
            recordId: made.id,
            objectKey,
            fileName: name,
            mimeType: "application/pdf",
            size: bytes.length,
            createdBy: s.member.id,
          })
          .returning();
        return row?.id ?? "";
      };
      const path = `/quality/controlled-document/${made.id}`;
      const draft = `${path}/revisions/${made.revisions[0].id}`;
      const drop = (fileId: string) =>
        s.status(
          s.member,
          "DELETE",
          `/workspace/${s.workspaceId}/records/controlled_document/${made.id}/files/${fileId}`,
        );
      const spare = await attach("spare.pdf");
      await s.ok(s.member, "PATCH", draft, { bodyFileId: spare });
      expect(await drop(spare)).toBeLessThan(300);

      const fileId = await attach("rules.pdf");
      await s.ok(s.member, "PATCH", draft, { bodyFileId: fileId });
      await s.ok(s.member, "POST", `${draft}/submit`);
      expect(await drop(fileId)).toBe(409);
      await s.ok(s.owner, "POST", `${draft}/approve`, {});
      expect(await drop(fileId)).toBe(409);
      const [row] = await db
        .select()
        .from(controlledDocumentRevisionTable)
        .where(eq(controlledDocumentRevisionTable.documentId, made.id));
      expect(row?.bodyFileId).toBe(fileId);
      expect(row?.bodyHash).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      vi.unstubAllEnvs();
      await rm(storageDir, { recursive: true, force: true });
    }
  });

  it("takes no private page as its text, and leaks no title", async () => {
    const s = await scene();
    const pageId = await s.page();
    const access = (value: "public" | "private") =>
      db
        .update(pageTable)
        .set({ access: value })
        .where(eq(pageTable.id, pageId));
    await access("private");
    const list = `${s.w}/controlled-documents`;
    const body = { title: "Steps", bodyPageId: pageId };
    // Missing to everyone but its owner, who is told why not.
    expect(await s.status(s.member, "POST", list, body)).toBe(404);
    expect(await s.status(s.owner, "POST", list, body)).toBe(400);

    await access("public");
    const made = await s.ok(s.owner, "POST", list, body);
    const path = `/quality/controlled-document/${made.id}`;
    const draft = `${path}/revisions/${made.revisions[0].id}`;
    await access("private");
    const seen = await s.request(s.member, "GET", path);
    expect(seen.status).toBe(200);
    expect(seen.text).not.toContain("Cleaning steps");
    expect(await s.status(s.owner, "POST", `${draft}/submit`)).toBe(400);
    await access("public");
    await s.ok(s.member, "POST", `${draft}/submit`);
    await access("private");
    const admin = await addWorkspaceMember(s.workspaceId, "admin");
    expect(await s.status(admin, "POST", `${draft}/approve`, {})).toBe(409);
  });

  it("links to an item and back, and hides a page the reader can't see", async () => {
    const s = await released();
    const itemId = await s.item("Q-PART");
    const linked = await s.ok(s.member, "POST", `${s.path}/links`, {
      targetType: "item",
      targetId: itemId,
    });
    expect(linked.links).toMatchObject([
      { targetType: "item", targetId: itemId, label: "Q-PART Q-PART name" },
    ]);
    const found = await s.ok(
      s.viewer,
      "GET",
      `${s.w}/controlled-documents?itemId=${itemId}`,
    );
    expect(found.documents).toHaveLength(1);
    const unlinked = await s.ok(
      s.member,
      "DELETE",
      `${s.path}/links/${linked.links[0].id}`,
    );
    expect(unlinked.links).toEqual([]);

    expect(
      (
        await s.ok(
          s.viewer,
          "GET",
          `${s.w}/documents-in-force?itemId=${itemId}`,
        )
      ).documents,
    ).toEqual([]);

    await s.restrict();
    const pageId = await s.page(true);
    const body = { title: "Secret steps", bodyPageId: pageId };
    expect(
      await s.status(s.member, "POST", `${s.w}/controlled-documents`, body),
    ).toBe(404);
    const made = await s.ok(
      s.owner,
      "POST",
      `${s.w}/controlled-documents`,
      body,
    );
    const seen = await s.ok(
      s.member,
      "GET",
      `/quality/controlled-document/${made.id}`,
    );
    expect(seen.revisions[0].body).toMatchObject({ name: null });
    // Never in force, so it may go; only with the delete right.
    const path = `/quality/controlled-document/${made.id}`;
    expect(await s.status(s.member, "DELETE", path)).toBe(403);
    await s.ok(s.owner, "DELETE", path);
    expect(await s.status(s.owner, "GET", path)).toBe(404);
  });
});

describe("where a controlled document is used", () => {
  async function linked() {
    const s = await scene(["items", "production", "quality"]);
    const { workspaceId } = s;
    const itemId = await s.item("Q-PART");
    const [instruction] = await db
      .insert(workInstructionTable)
      .values({ workspaceId, number: "WI-7", name: "Press the bearing" })
      .returning();
    const instructionId = instruction?.id ?? "";
    const made = await s.ok(s.member, "POST", `${s.w}/controlled-documents`, {
      title: "Pressing",
      bodyPageId: await s.page(),
    });
    const path = `/quality/controlled-document/${made.id}`;
    for (const link of [
      { targetType: "item", targetId: itemId },
      { targetType: "work_instruction", targetId: instructionId },
    ]) {
      await s.ok(s.member, "POST", `${path}/links`, link);
    }
    /** Someone whose role reads only this. */
    const reader = async (role: string, permission: Json) => {
      await db.insert(workspaceRoleTable).values({
        workspaceId,
        role,
        permission: JSON.stringify({ workspace: ["read"], ...permission }),
      });
      return addWorkspaceMember(workspaceId, role);
    };
    return { ...s, itemId, instructionId, made, path, reader };
  }

  it("names an item or an instruction only to people who may read it", async () => {
    const s = await linked();
    const labels = async (as: User) =>
      (await s.ok(as, "GET", s.path)).links.map((link: Json) => link.label);
    const item = "Q-PART Q-PART name";
    const instruction = "WI-7 Press the bearing";
    const documents = { controlled_document: ["read"] };
    expect(await labels(s.viewer)).toEqual([item, instruction]);

    const bare = await s.reader("auditor", documents);
    const seen = await s.request(bare, "GET", s.path);
    for (const secret of ["Q-PART", "WI-7", s.itemId, s.instructionId]) {
      expect(seen.text).not.toContain(secret);
    }
    expect(seen.json.links).toMatchObject([
      { targetType: "item", targetId: null, itemId: null, label: null },
      { targetType: "work_instruction", targetId: null, label: null },
    ]);
    const floor = await s.reader("floor", {
      ...documents,
      work_instruction: ["read"],
    });
    expect(await labels(floor)).toEqual([null, instruction]);

    // An app that is off names nothing either, whatever the role.
    await s.switchOff("production");
    expect(await labels(s.owner)).toEqual([item, null]);
  });

  it("is shown there once in force, to people who may read documents", async () => {
    const s = await linked();
    const there = (query: string) => `${s.w}/documents-in-force?${query}`;
    const ofItem = there(`itemId=${s.itemId}`);
    expect((await s.ok(s.viewer, "GET", ofItem)).documents).toEqual([]);
    const draft = `${s.path}/revisions/${s.made.revisions[0].id}`;
    await s.ok(s.member, "POST", `${draft}/submit`);
    await s.ok(s.owner, "POST", `${draft}/approve`, {});
    const entry = {
      id: s.made.id,
      number: s.made.number,
      title: "Pressing",
      revision: 1,
      revisionId: s.made.revisions[0].id,
      hasText: true,
      file: null,
      operationIds: [],
    };
    for (const query of [
      `itemId=${s.itemId}`,
      `workInstructionId=${s.instructionId}`,
      // Linked twice, shown once.
      `itemId=${s.itemId}&workInstructionId=${s.instructionId}`,
    ]) {
      const found = await s.ok(s.viewer, "GET", there(query));
      expect(found.documents, query).toMatchObject([entry]);
    }
    const none = await s.ok(s.viewer, "GET", there("itemId=other"));
    expect(none.documents).toEqual([]);
    expect(await s.status(s.viewer, "GET", there(""))).toBe(400);
    const worker = await s.reader("worker", { item: ["read"] });
    expect(await s.status(worker, "GET", ofItem)).toBe(403);
    await s.ok(s.owner, "POST", `${s.path}/retire`, {});
    expect((await s.ok(s.viewer, "GET", ofItem)).documents).toEqual([]);
    await s.switchOff("quality");
    expect(await s.status(s.viewer, "GET", ofItem)).toBe(403);
  });
});

describe("risks and FMEAs", () => {
  it("scores a risk, tells its owner once when the review is due, and deletes it", async () => {
    const s = await scene();
    const list = `${s.w}/risks`;
    expect(await s.status(s.viewer, "POST", list, { title: "No" })).toBe(403);
    const supplierId = await s.supplier("Acme");
    const risk = await s.ok(s.member, "POST", list, {
      title: "One supplier for the bearing",
      likelihood: 4,
      severity: 5,
      targetType: "supplier",
      supplierId,
      reviewDate: dayOf(-1),
    });
    expect(risk).toMatchObject({
      score: 20,
      band: "high",
      overdue: true,
      owner: { id: s.member.id },
      target: { type: "supplier", id: supplierId },
    });
    expect(risk.number).toMatch(/^RSK-/);
    expect((await s.ok(s.viewer, "GET", `${list}?band=low`)).risks).toEqual([]);

    expect(await claimDueReviews()).toBe(1);
    expect(await claimDueReviews()).toBe(0);
    // A new day asks again.
    await db
      .update(riskTable)
      .set({ reviewDate: dayOf(-2) })
      .where(eq(riskTable.id, risk.id));
    expect(await claimDueReviews()).toBe(1);

    const path = `/quality/risk/${risk.id}`;
    const closed = await s.ok(s.member, "PATCH", path, { status: "closed" });
    expect(closed.overdue).toBe(false);
    expect(
      (await s.ok(s.viewer, "GET", `${list}?status=active`)).risks,
    ).toEqual([]);
    const again = await s.ok(s.member, "PATCH", path, { status: "open" });
    expect(again.overdue).toBe(true);
    expect(await s.status(s.member, "DELETE", path)).toBe(403);
    expect(await s.status(s.stranger, "GET", path)).toBe(404);
    await s.ok(s.owner, "DELETE", path);
    expect(await s.status(s.owner, "GET", path)).toBe(404);
  });

  it("hides a risk about a restricted project", async () => {
    const s = await scene();
    const risk = await s.ok(s.owner, "POST", `${s.w}/risks`, {
      title: "Secret launch slips",
      targetType: "project",
      projectId: s.projectId,
    });
    const path = `/quality/risk/${risk.id}`;
    await s.ok(s.member, "GET", path);
    await s.restrict();
    const hidden = await s.request(s.member, "GET", path);
    expect(hidden.status).toBe(404);
    expect(hidden.text).not.toContain("Secret");
    expect((await s.ok(s.member, "GET", `${s.w}/risks`)).risks).toEqual([]);
    const records = `/workspace/${s.workspaceId}/records/risk/${risk.id}`;
    expect(await s.status(s.member, "GET", `${records}/history`)).toBe(404);
    expect(await s.status(s.owner, "GET", `${records}/history`)).toBe(200);
  });

  it("keeps an FMEA's rows with their RPN before and after", async () => {
    const s = await scene();
    const itemId = await s.item("Q-HOUSING");
    const fmea = await s.ok(s.member, "POST", `${s.w}/fmeas`, {
      title: "Housing",
      kind: "process",
      itemId,
    });
    const path = `/quality/fmea/${fmea.id}`;
    expect(
      await s.status(s.viewer, "POST", `${path}/rows`, { failureMode: "X" }),
    ).toBe(403);
    expect(
      await s.status(s.member, "POST", `${path}/rows`, {
        failureMode: "X",
        severity: 11,
      }),
    ).toBe(400);
    const added = await s.ok(s.member, "POST", `${path}/rows`, {
      failureMode: "Bore too large",
      severity: 8,
      occurrence: 5,
      detection: 6,
    });
    const row = added.rows[0];
    expect(row).toMatchObject({ rpn: 240, revisedRpn: null });
    const better = await s.ok(s.member, "PATCH", `${path}/rows/${row.id}`, {
      revisedSeverity: 8,
      revisedOccurrence: 2,
      revisedDetection: 3,
    });
    expect(better.rows[0]).toMatchObject({ rpn: 240, revisedRpn: 48 });
    const [listed] = (await s.ok(s.viewer, "GET", `${s.w}/fmeas`)).fmeas;
    expect(listed).toMatchObject({ rowCount: 1, item: { id: itemId } });
    const empty = await s.ok(s.member, "DELETE", `${path}/rows/${row.id}`);
    expect(empty.rows).toEqual([]);
    expect(await s.status(s.member, "DELETE", path)).toBe(403);
    await s.ok(s.owner, "DELETE", path);
    expect(await s.status(s.owner, "GET", path)).toBe(404);
  });
});

const SECTIONS = ["containment", "root_cause"];
const ANSWER = {
  name: "Pat Supplier",
  responses: { containment: "Stopped the line", root_cause: "Worn tool" },
};

async function scarScene() {
  const s = await scene();
  const supplierId = await s.supplier("Acme");
  const issue = await s.ok(s.owner, "POST", `${s.w}/issues`, {
    projectId: s.projectId,
    title: "Internal words about the bore",
    description: "Never for the supplier",
  });
  const asks = `/quality/issue/${issue.id}/scars`;
  const named = () =>
    s.ok(s.member, "PUT", `/quality/issue/${issue.id}/supplier`, {
      supplierId,
    });
  const make = async () => {
    await named();
    return s.ok(s.member, "POST", asks, {
      sections: SECTIONS,
      request: "Ten parts are out of size",
      dueDate: dayOf(7),
    });
  };
  const link = async (scarId: string, body: Json = {}) => {
    const made = await s.ok(
      s.member,
      "POST",
      `/workspace/${s.workspaceId}/share-links`,
      { recordType: "supplier_car", recordId: scarId, ...body },
    );
    return { id: made.id as string, token: tokenOf(made.url) };
  };
  const open = (token: string) =>
    s.request(null, "GET", "/public-supplier/scar", undefined, {
      "x-share-token": token,
    });
  /** Answers the revision the link shows now, unless the body names one. */
  const answer = async (token: string, body: Json = ANSWER) => {
    const { revision = 1 } = (await open(token)).json;
    return s.request(
      null,
      "POST",
      "/public-supplier/scar/answer",
      { revision, ...body },
      { "x-share-token": token },
    );
  };
  return { ...s, supplierId, issue, asks, named, make, link, open, answer };
}

describe("supplier corrective action requests", () => {
  it("is answered over the link, sent back, answered again and accepted", async () => {
    const s = await scarScene();
    // Who is asked comes from the NCR.
    expect(await s.status(s.member, "POST", s.asks, {})).toBe(422);
    const scar = await s.make();
    expect(scar.number).toMatch(/^SCAR-/);
    expect(scar.status).toBe("draft");
    expect(await s.status(s.member, "POST", s.asks, {})).toBe(409);
    const path = `/quality/scar/${scar.id}`;

    const { token } = await s.link(scar.id);
    expect((await s.ok(s.viewer, "GET", path)).status).toBe("sent");
    const seen = await s.open(token);
    expect(seen.status, seen.text).toBe(200);
    expect(seen.json).toMatchObject({
      number: scar.number,
      supplierName: "Acme",
      request: "Ten parts are out of size",
      canAnswer: true,
      decisionNote: null,
    });
    expect(seen.text).not.toContain("Internal words");
    expect(seen.text).not.toContain("Never for the supplier");
    expect(seen.text).not.toContain(s.member.name);

    const half = { ...ANSWER, responses: { containment: "Stopped" } };
    expect((await s.answer(token, half)).status).toBe(400);
    const sent = await s.answer(token);
    expect(sent.status, sent.text).toBe(200);
    expect(sent.json).toMatchObject({ canAnswer: false, status: "responded" });
    // A second answer counts for nothing.
    expect((await s.answer(token)).status).toBe(409);
    await expect
      .poll(async () =>
        (
          await db
            .select({ type: notificationTable.type })
            .from(notificationTable)
            .where(eq(notificationTable.userId, s.member.id))
        ).map(({ type }) => type),
      )
      .toContain("scar_answered");

    const decide = `${path}/decide`;
    expect(
      await s.status(s.member, "POST", decide, { decision: "accept" }),
    ).toBe(403);
    expect(
      await s.status(s.owner, "POST", decide, { decision: "reject" }),
    ).toBe(400);
    await s.ok(s.owner, "POST", decide, {
      decision: "reject",
      note: "Say why the tool was worn",
    });
    expect((await s.open(token)).json).toMatchObject({
      canAnswer: true,
      decisionNote: "Say why the tool was worn",
    });
    expect((await s.answer(token)).status).toBe(200);
    const accepted = await s.ok(s.owner, "POST", decide, {
      decision: "accept",
    });
    expect(accepted).toMatchObject({ status: "accepted", responseCount: 2 });
    expect((await s.answer(token)).status).toBe(409);
    expect(
      await s.status(
        s.member,
        "POST",
        `/workspace/${s.workspaceId}/share-links`,
        { recordType: "supplier_car", recordId: scar.id },
      ),
    ).toBe(422);
    const closed = await s.ok(s.owner, "POST", `${path}/close`);
    expect(closed.status).toBe("closed");
    expect(await s.status(s.owner, "DELETE", path)).toBe(409);

    // Events carry ids, numbers and states, never what was written.
    const said = JSON.stringify(vi.mocked(publishEvent).mock.calls);
    expect(eventsNamed("quality.scar_responded")).toHaveLength(2);
    for (const text of [
      "out of size",
      "Worn tool",
      "Say why",
      "Pat Supplier",
    ]) {
      expect(said).not.toContain(text);
    }
    await settleAuditWrites();
    const audited = await db
      .select({ action: auditLogTable.action })
      .from(auditLogTable)
      .where(eq(auditLogTable.workspaceId, s.workspaceId));
    expect(audited.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        "quality.scar_sent",
        "quality.scar_rejected",
        "quality.scar_accepted",
        "quality.scar_closed",
      ]),
    );
  });

  it("refuses an answer to a text that changed since", async () => {
    const s = await scarScene();
    const scar = await s.make();
    const path = `/quality/scar/${scar.id}`;
    // A draft changes freely: nobody read it yet.
    await s.ok(s.member, "PATCH", path, { request: "Ten parts are too big" });
    const { token } = await s.link(scar.id);
    expect((await s.open(token)).json.revision).toBe(1);

    // Saved as it was: still the same text.
    await s.ok(s.member, "PATCH", path, { request: "Ten parts are too big" });
    expect((await s.open(token)).json.revision).toBe(1);

    await s.ok(s.member, "PATCH", path, { request: "Twelve parts are" });
    const stale = await s.answer(token, { ...ANSWER, revision: 1 });
    expect(stale.status).toBe(409);
    expect(stale.text).toContain("Read the new text");
    expect(await s.ok(s.viewer, "GET", path)).toMatchObject({
      status: "sent",
      responses: {},
      responseCount: 0,
    });
    // An answer that names no revision says nothing about what was read.
    expect(
      (await s.answer(token, { ...ANSWER, revision: undefined })).status,
    ).toBe(400);
    expect((await s.open(token)).json).toMatchObject({
      revision: 2,
      request: "Twelve parts are",
    });
    expect((await s.answer(token, { ...ANSWER, revision: 2 })).status).toBe(
      200,
    );
    // Sent back with a note: a page opened before the note is stale too.
    await s.ok(s.owner, "POST", `${path}/decide`, {
      decision: "reject",
      note: "Say why",
    });
    expect((await s.answer(token, { ...ANSWER, revision: 2 })).status).toBe(
      409,
    );
    expect((await s.answer(token, { ...ANSWER, revision: 3 })).status).toBe(
      200,
    );
  });

  it("keeps a supplier that has requests", async () => {
    const s = await scarScene();
    const scar = await s.make();
    const supplier = `/purchasing/${s.workspaceId}/suppliers/${s.supplierId}`;
    expect(await s.status(s.owner, "DELETE", supplier)).toBe(409);
    expect(
      await s.ok(s.owner, "GET", `/quality/scar/${scar.id}`),
    ).toMatchObject({ number: scar.number, supplier: { id: s.supplierId } });
  });

  it("answers every dead link the same way", async () => {
    const s = await scarScene();
    const scar = await s.make();
    const revoked = await s.link(scar.id);
    await s.ok(
      s.member,
      "DELETE",
      `/workspace/${s.workspaceId}/share-links/${revoked.id}`,
    );
    const expired = await s.link(scar.id);
    await db
      .update(shareLinkTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(shareLinkTable.id, expired.id));
    const otherKind = await s.link(scar.id);
    await db
      .update(shareLinkTable)
      .set({ kind: "supplier_quote" })
      .where(eq(shareLinkTable.id, otherKind.id));
    const unknown = await s.open("A".repeat(43));
    expect(unknown.status).toBe(404);
    for (const { token } of [revoked, expired, otherKind]) {
      const read = await s.open(token);
      expect([read.status, read.text]).toEqual([404, unknown.text]);
      const write = await s.answer(token);
      expect([write.status, write.text]).toEqual([404, unknown.text]);
    }
    expect((await s.request(null, "GET", "/public-supplier/scar")).status).toBe(
      404,
    );

    const live = await s.link(scar.id);
    expect((await s.open(live.token)).status).toBe(200);
    const huge = { ...ANSWER, name: "x".repeat(70_000) };
    expect((await s.answer(live.token, huge)).status).toBe(413);
    for (const app of ["purchasing", "quality"]) {
      await s.switchOff(app);
      expect((await s.open(live.token)).status).toBe(404);
      expect(await s.status(s.owner, "GET", `/quality/scar/${scar.id}`)).toBe(
        403,
      );
      await db
        .update(workspaceAppTable)
        .set({ enabled: true })
        .where(eq(workspaceAppTable.appKey, app));
    }
    const [row] = await db
      .select({ status: supplierCarTable.status })
      .from(supplierCarTable)
      .where(eq(supplierCarTable.id, scar.id));
    expect(row?.status).toBe("sent");
  });

  it("keeps drafts deletable, viewers reading and restricted NCRs hidden", async () => {
    const s = await scarScene();
    const draft = await s.make();
    const path = `/quality/scar/${draft.id}`;
    expect(
      await s.status(s.viewer, "PATCH", path, { request: "Changed" }),
    ).toBe(403);
    expect(await s.status(s.stranger, "GET", path)).toBe(404);
    // An open request holds the NCR's supplier.
    expect(
      await s.status(s.owner, "PUT", `/quality/issue/${s.issue.id}/supplier`, {
        supplierId: null,
      }),
    ).toBe(409);
    await s.ok(s.member, "DELETE", path);
    await s.ok(s.owner, "PUT", `/quality/issue/${s.issue.id}/supplier`, {
      supplierId: null,
    });

    const scar = await s.make();
    await s.ok(s.member, "POST", `/quality/scar/${scar.id}/send`);
    await s.restrict();
    expect(await s.status(s.member, "GET", `/quality/scar/${scar.id}`)).toBe(
      404,
    );
    expect((await s.ok(s.member, "GET", `${s.w}/scars`)).scars).toEqual([]);
    expect(
      await s.status(
        s.member,
        "POST",
        `/workspace/${s.workspaceId}/share-links`,
        { recordType: "supplier_car", recordId: scar.id },
      ),
    ).toBe(404);
    expect((await s.ok(s.owner, "GET", `${s.w}/scars`)).scars).toHaveLength(1);
  });
});

describe("the supplier scorecard", () => {
  it("rates receipts, inspections and answers, without prices or hidden NCRs", async () => {
    const s = await scarScene();
    const { workspaceId } = s;
    const itemId = await s.item("Q-BOLT");
    const [site] = await db
      .insert(siteTable)
      .values({ workspaceId, code: "MAIN", name: "Main" })
      .returning();
    const [bin] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: "Shelf", code: "S1" })
      .returning();
    await db.insert(inventoryLocationTable).values({
      registerItemId: bin?.id ?? "",
      workspaceId,
      siteId: site?.id ?? "",
    });
    const receive = async (promisedDate: string) => {
      const { id } = await s.ok(s.owner, "POST", `${s.p}/orders`, {
        supplierId: s.supplierId,
        lines: [{ itemId, quantity: "10", unitPrice: "7.77", promisedDate }],
      });
      await s.ok(s.owner, "POST", `${s.p}/orders/${id}/release`, {
        acknowledgedWarnings: ["item_draft", "price_missing"],
      });
      const [line] = (await s.ok(s.owner, "GET", `${s.p}/orders/${id}`)).lines;
      await s.ok(s.owner, "POST", `${s.p}/orders/${id}/receive`, {
        siteId: site?.id,
        lines: [{ lineId: line.id, quantity: "10", binId: bin?.id }],
      });
      return { orderId: id as string, lineId: line.id as string };
    };
    const good = await receive(dayOf(5));
    const late = await receive(dayOf(-5));
    for (const [{ lineId }, inspection] of [
      [good, "passed"],
      [late, "failed"],
    ] as const) {
      await db
        .update(inventoryDocumentLineTable)
        .set({ inspection })
        .where(eq(inventoryDocumentLineTable.sourceLineId, lineId));
    }
    const scar = await s.make();
    const { token } = await s.link(scar.id);
    // Sent, with days left to answer: neither in time nor late.
    const [waiting] = (await s.ok(s.viewer, "GET", `${s.w}/supplier-scorecard`))
      .rows;
    expect(waiting).toMatchObject({
      scarsSent: 1,
      scarsDue: 0,
      responseRate: null,
      score: 50,
    });
    await db
      .update(supplierCarTable)
      .set({ dueDate: dayOf(-3) })
      .where(eq(supplierCarTable.id, scar.id));
    const [overdue] = (await s.ok(s.viewer, "GET", `${s.w}/supplier-scorecard`))
      .rows;
    expect(overdue).toMatchObject({ scarsDue: 1, responseRate: 0, score: 33 });
    await db
      .update(supplierCarTable)
      .set({ dueDate: scar.dueDate })
      .where(eq(supplierCarTable.id, scar.id));
    expect((await s.answer(token)).status).toBe(200);

    const card = await s.request(s.viewer, "GET", `${s.w}/supplier-scorecard`);
    expect(card.status, card.text).toBe(200);
    expect(card.json.rows).toMatchObject([
      {
        supplier: { id: s.supplierId, name: "Acme" },
        inspectedQuantity: 20,
        rejectedQuantity: 10,
        rejectRate: 0.5,
        onTimeRate: 0.5,
        responseRate: 1,
        ncrs: 1,
        // (0.5 passed + 0.5 on time + 1 answered) / 3
        score: 67,
      },
    ]);
    expect(card.text).not.toMatch(/price|cost|7\.77|USD/i);

    const trend = await s.ok(
      s.viewer,
      "GET",
      `${s.w}/suppliers/${s.supplierId}/scorecard`,
    );
    expect(trend.periods).toHaveLength(6);
    expect(trend.periods.at(-1).row.score).toBe(67);
    const old = await s.ok(
      s.viewer,
      "GET",
      `${s.w}/supplier-scorecard?date=2020-01-15`,
    );
    expect(old).toMatchObject({ start: "2020-01-01", rows: [] });

    // The late, failed receipt is of an order in the project nobody else sees.
    await db
      .update(purchaseOrderTable)
      .set({ projectId: s.projectId })
      .where(eq(purchaseOrderTable.id, late.orderId));
    await s.restrict();
    const outside = await s.ok(s.member, "GET", `${s.w}/supplier-scorecard`);
    expect(outside.rows[0]).toMatchObject({
      inspectedQuantity: 10,
      rejectedQuantity: 0,
      onTimeRate: 1,
      ncrs: 0,
      scarsSent: 0,
      responseRate: null,
      score: 100,
    });
    const inside = await s.ok(s.owner, "GET", `${s.w}/supplier-scorecard`);
    expect(inside.rows[0]).toMatchObject({ inspectedQuantity: 20, score: 67 });
    expect(
      await s.status(s.stranger, "GET", `${s.w}/supplier-scorecard`),
    ).toBeGreaterThanOrEqual(403);
  });
});

describe("control charts and failed calibrations", () => {
  async function measured() {
    const s = await scene();
    const itemId = await s.item("Q-SHAFT");
    const [asset] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: s.workspaceId,
        kind: "asset",
        name: "Micrometer",
        code: "MIC-1",
      })
      .returning();
    const gaugeId = asset?.id ?? "";
    const gauge = `/quality/gauge/${gaugeId}`;
    await s.ok(s.owner, "PUT", gauge, { calibrationIntervalDays: 365 });
    const calibrate = (result: "pass" | "fail", at: Date) =>
      s.ok(s.owner, "POST", `${gauge}/calibrations`, {
        calibratedAt: at.toISOString(),
        result,
      });
    await calibrate("pass", new Date(Date.now() - 10 * DAY));
    const plan = await s.ok(s.owner, "POST", `${s.w}/inspection-plans`, {
      name: "Shaft check",
      usage: "final",
      itemId,
      samplingRule: "first_n",
      sampleCount: 3,
      characteristics: [
        {
          name: "Diameter",
          kind: "number",
          nominal: 10,
          lowerLimit: 9.9,
          upperLimit: 10.1,
          unit: "mm",
        },
        { name: "Look", kind: "pass_fail" },
      ],
    });
    await s.ok(s.owner, "POST", `/quality/inspection-plan/${plan.id}/activate`);
    const lot = async (values: number[]) => {
      const opened = await s.ok(s.member, "POST", `${s.w}/inspection-lots`, {
        planId: plan.id,
        lotSize: "50",
      });
      await s.ok(
        s.member,
        "PUT",
        `/quality/inspection-lot/${opened.id}/readings`,
        {
          readings: values.map((numberValue, index) => ({
            characteristicId: opened.characteristics[0].id,
            sampleIndex: index + 1,
            numberValue,
            gaugeId,
          })),
        },
      );
      return opened as Json;
    };
    const lots = [
      await lot([10, 10.02, 9.98]),
      await lot([10.01, 10.03, 9.99]),
      await lot([9.99, 10, 9.97]),
    ];
    return { ...s, itemId, plan, lots, gauge, calibrate };
  }

  it("charts measured characteristics, without the lots of hidden projects", async () => {
    const s = await measured();
    const { characteristics } = await s.ok(s.viewer, "GET", `${s.w}/spc`);
    expect(characteristics).toMatchObject([
      { name: "Diameter", readings: 9, lots: 3, itemNumber: "Q-SHAFT" },
    ]);
    const [found] = characteristics;
    const chart = `${s.w}/spc/chart?familyId=${found.familyId}&key=${found.key}`;
    const drawn = await s.ok(s.viewer, "GET", chart);
    expect(drawn.analysis).toMatchObject({
      chart: "xbar_r",
      readings: 9,
      enough: false,
    });
    expect(drawn.analysis.points).toHaveLength(3);
    expect(drawn.analysis.cpk).toBeGreaterThan(1);
    expect(await s.status(s.viewer, "GET", `${chart}-gone`)).toBe(404);
    expect(
      (await s.ok(s.viewer, "GET", `${s.w}/spc?q=nothing`)).characteristics,
    ).toEqual([]);

    // One lot belongs to a work order in a project only the owner sees.
    const [task] = await db
      .insert(taskTable)
      .values({ projectId: s.projectId, title: "Hidden order", number: 1 })
      .returning();
    const [order] = await db
      .insert(workOrderTable)
      .values({
        workspaceId: s.workspaceId,
        number: "WO-1",
        taskId: task?.id ?? "",
        itemId: s.itemId,
        quantity: "5",
      })
      .returning();
    await db
      .update(inspectionLotTable)
      .set({ workOrderId: order?.id })
      .where(eq(inspectionLotTable.id, s.lots[0]?.id));
    await s.restrict();
    expect((await s.ok(s.member, "GET", chart)).analysis.points).toHaveLength(
      2,
    );
    expect((await s.ok(s.owner, "GET", chart)).analysis.points).toHaveLength(3);
    await s.switchOff("quality");
    expect(await s.status(s.owner, "GET", `${s.w}/spc`)).toBe(403);
  });

  it("lists the results in doubt until the gauge passes again", async () => {
    const s = await measured();
    const impact = `${s.gauge}/impact`;
    expect(await s.ok(s.viewer, "GET", impact)).toMatchObject({
      failedAt: null,
      results: [],
    });
    await s.calibrate("fail", new Date(Date.now() - 1000));
    const doubt = await s.ok(s.viewer, "GET", impact);
    expect(doubt.failedAt).toBeTruthy();
    expect(doubt.since).toBeTruthy();
    expect(doubt.results).toHaveLength(9);
    expect(doubt.results[0]).toMatchObject({
      kind: "lot",
      characteristic: "Diameter",
    });
    expect(await s.status(s.stranger, "GET", impact)).toBe(404);
    // Results from before the last pass were never in doubt.
    await s.calibrate("pass", new Date());
    expect((await s.ok(s.viewer, "GET", impact)).results).toEqual([]);
    const plain = await addWorkspaceMember(s.workspaceId, "viewer");
    const [other] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: s.workspaceId,
        kind: "asset",
        name: "Ladder",
        code: "LAD-1",
      })
      .returning();
    expect(
      await s.status(plain, "GET", `/quality/gauge/${other?.id}/impact`),
    ).toBe(404);
  });
});
