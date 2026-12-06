import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { setPublicBoardInstanceState } from "../../apps/api/src/public-board/instance-state";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { resetPublicBoardState } from "./helpers/public-board";
import { setProjectPublic } from "./helpers/publication";

const { readObject } = vi.hoisted(() => ({
  readObject: vi.fn(async () => ({
    body: new Uint8Array([1, 2, 3]),
    contentType: "image/png",
    contentLength: 3,
  })),
}));
vi.mock("../../apps/api/src/storage/s3", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPrivateObject: readObject,
}));

// LOW-7: a published board hides some tasks (triage, backlog unless shown,
// archived). Their files must not be readable signed out just because the
// project is public; only what the board shows is public.
describe("API integration: public board files follow what the board shows", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    resetPublicBoardState();
  });
  afterAll(() => setPublicBoardInstanceState(null));

  async function scene() {
    const member = await createWorkspaceMember();
    const w = member.workspace.id;
    const { project } = await createProjectFixture({ workspaceId: w });
    await db.insert(schema.columnTable).values({
      projectId: project.id,
      name: "Triage",
      slug: "triage",
      position: 99,
      group: "triage",
    });
    await setProjectPublic(project.id, true);
    const setComments = (commentsEnabled: boolean) =>
      db
        .update(schema.projectPublicationTable)
        .set({ commentsEnabled })
        .where(eq(schema.projectPublicationTable.projectId, project.id));
    await setComments(true);
    let number = 0;
    const task = async (
      values: Partial<typeof schema.taskTable.$inferInsert> = {},
    ) => {
      number += 1;
      const [row] = await db
        .insert(schema.taskTable)
        .values({ projectId: project.id, title: "T", number, ...values })
        .returning();
      if (!row) throw new Error("no task");
      return row;
    };
    const file = async (taskId: string | null, surface = "description") => {
      const [asset] = await db
        .insert(schema.assetTable)
        .values({
          workspaceId: w,
          projectId: project.id,
          taskId,
          objectKey: randomUUID(),
          filename: "image.png",
          mimeType: "image/png",
          size: 3,
          surface,
          createdBy: member.user.id,
        })
        .returning();
      if (!asset) throw new Error("no asset");
      return asset;
    };
    const { app } = createApp();
    const signedOut = async (id: string) => {
      mockAnonymousSession();
      return (await app.request(`/api/asset/${id}`)).status;
    };
    const signedIn = async (id: string) => {
      mockAuthenticatedSession(member.user);
      return (await app.request(`/api/asset/${id}`)).status;
    };
    return { member, project, task, file, signedOut, signedIn, setComments };
  }

  it("serves the images of tasks the board shows", async () => {
    const { task, file, signedOut } = await scene();
    const shown = await task({ status: "to-do" });
    expect(await signedOut((await file(shown.id)).id)).toBe(200);
    expect(await signedOut((await file(null)).id)).toBe(200);
  });

  it("hides the images of a triage task, also in its public comments", async () => {
    const { task, file, signedOut, signedIn } = await scene();
    const request = await task({ status: "triage" });
    const image = await file(request.id);
    const inComment = await file(request.id, "comment");
    await db.insert(schema.activityTable).values({
      taskId: request.id,
      type: "comment",
      visibility: "public",
      content: `![shot](https://margaya.test/api/asset/${inComment.id})`,
    });
    expect(await signedOut(image.id)).toBe(401);
    expect(await signedOut(inComment.id)).toBe(401);
    expect(await signedIn(image.id)).toBe(200);
    expect(await signedIn(inComment.id)).toBe(200);
  });

  it("serves public comment files only while the board shows comments", async () => {
    const { task, file, signedOut, signedIn, setComments } = await scene();
    const shown = await task({ status: "to-do" });
    const inComment = await file(shown.id, "comment");
    await db.insert(schema.activityTable).values({
      taskId: shown.id,
      type: "comment",
      visibility: "public",
      content: `![shot](https://margaya.test/api/asset/${inComment.id})`,
    });
    expect(await signedOut(inComment.id)).toBe(200);
    await setComments(false);
    expect(await signedOut(inComment.id)).toBe(401);
    expect(await signedIn(inComment.id)).toBe(200);
  });

  it("hides backlog images unless the board shows the backlog", async () => {
    const { project, task, file, signedOut } = await scene();
    const planned = await task({ status: "planned" });
    const image = await file(planned.id);
    expect(await signedOut(image.id)).toBe(401);
    await db
      .update(schema.projectPublicationTable)
      .set({ showBacklog: true })
      .where(eq(schema.projectPublicationTable.projectId, project.id));
    expect(await signedOut(image.id)).toBe(200);
  });

  it("hides the images of an archived task and of an archived board", async () => {
    const { project, task, file, signedOut, signedIn } = await scene();
    const archived = await task({ status: "to-do", archivedAt: new Date() });
    const archivedImage = await file(archived.id);
    expect(await signedOut(archivedImage.id)).toBe(401);
    expect(await signedIn(archivedImage.id)).toBe(200);

    const shown = await task({ status: "to-do" });
    const image = await file(shown.id);
    expect(await signedOut(image.id)).toBe(200);
    await db
      .update(schema.projectTable)
      .set({ archivedAt: new Date() })
      .where(eq(schema.projectTable.id, project.id));
    expect(await signedOut(image.id)).toBe(401);
  });

  it("hides every image once the board is unpublished or public boards are off", async () => {
    const { project, task, file, signedOut } = await scene();
    const shown = await task({ status: "to-do" });
    const image = await file(shown.id);
    expect(await signedOut(image.id)).toBe(200);

    resetPublicBoardState({ publicBoards: false });
    expect(await signedOut(image.id)).toBe(401);
    resetPublicBoardState();

    await setProjectPublic(project.id, false);
    expect(await signedOut(image.id)).toBe(401);
  });

  it("doesn't let a hidden task's text keep a trashed file public", async () => {
    const { task, file, signedOut } = await scene();
    const source = await task({ status: "to-do", deletedAt: new Date() });
    const image = await file(source.id);
    const embed = `![shot](https://margaya.test/api/asset/${image.id})`;

    const holder = await task({ status: "triage", description: embed });
    expect(await signedOut(image.id)).toBe(401);

    await db
      .update(schema.taskTable)
      .set({ status: "planned" })
      .where(eq(schema.taskTable.id, holder.id));
    expect(await signedOut(image.id)).toBe(401);

    await db
      .update(schema.taskTable)
      .set({ status: "to-do", archivedAt: new Date() })
      .where(eq(schema.taskTable.id, holder.id));
    expect(await signedOut(image.id)).toBe(401);

    await db
      .update(schema.taskTable)
      .set({ archivedAt: null })
      .where(eq(schema.taskTable.id, holder.id));
    expect(await signedOut(image.id)).toBe(200);
  });
});
