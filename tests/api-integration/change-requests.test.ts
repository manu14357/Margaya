import { and, eq, inArray } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { storedCopyViewer } from "../../apps/api/src/app-record/access";
import { MAX_CATEGORIES } from "../../apps/api/src/change-request/types";
import db, { schema } from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  auditLogTable,
  changeRequestCategoryTable,
  changeRequestItemTable,
  changeRequestTable,
  favoriteTable,
  itemFileMetaTable,
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
  projectMemberTable,
  recentVisitTable,
  recordAttachmentTable,
  recordCommentTable,
  recordEventTable,
  recordTagTable,
  recordTaskLinkTable,
  storageUploadTable,
  taskApprovalRequestTable,
  unitTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import {
  canReadFile,
  memberRole,
} from "../../apps/api/src/record-file/service";
import requestApprovalController from "../../apps/api/src/task-approval/controllers/request-approval";
import { defaultRolePayloads } from "../../packages/permissions/src";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Engineering change requests end to end: roles and hidden 404s,
// the freeze (stage guard and the make-method lock), the approval gate
// (approved only through the task's approval), compare-and-swap stage
// moves, idempotent release in one transaction, and the guard that keeps
// a change's new parts off tasks and other BOMs until release.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

const ALL_WARNINGS = [
  "change_request.draft_unchanged",
  "change_request.base_changed",
  "change_request.new_part_without_method",
  "change_request.no_cutover",
  "change_request.item_in_other_change",
  "change_request.source_not_current",
  "change_request.parents_keep_old",
  "change_request.draft_empty",
  "change_request.open_subtasks",
];

const published: { type: string; data: Json }[] = [];

beforeAll(async () => {
  for (const type of [
    "change_request.stage_changed",
    "change_request.released",
    "item_method.activated",
  ]) {
    await subscribeToEvent<Json>(type, async (data) => {
      published.push({ type, data });
    });
  }
});

beforeEach(async () => {
  await resetTestDatabase();
  published.length = 0;
});

async function eventually<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 5_000,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  let value = await read();
  while (!done(value) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    value = await read();
  }
  return value;
}

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = (await addWorkspaceMember(workspace.id, "member")) as User;
  const viewer = (await addWorkspaceMember(workspace.id, "viewer")) as User;
  if (appOn) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "items",
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const [each] = await db
    .insert(unitTable)
    .values({
      workspaceId: workspace.id,
      code: "ea",
      name: "Each",
      dimension: "count",
    })
    .returning();
  if (!each) throw new Error("no unit");

  let counter = 0;
  /** A released item with an active make method (v1). */
  const item = async (
    name: string,
    values: Partial<typeof itemTable.$inferInsert> = {},
  ) => {
    counter += 1;
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId: workspace.id,
        number: `IT-${String(counter).padStart(5, "0")}`,
        kind: "part",
        name,
        unitId: each.id,
        supply: "make",
        revisionStatus: "released",
        ...values,
      })
      .returning();
    if (!row) throw new Error("no item");
    const [method] = await db
      .insert(itemMethodTable)
      .values({
        workspaceId: workspace.id,
        itemId: row.id,
        version: 1,
        status: "active",
      })
      .returning();
    if (!method) throw new Error("no method");
    return { ...row, methodId: method.id };
  };

  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const cr = (as: User, method: string, path: string, body?: unknown) =>
    request(as, method, `/change-request${path}`, body);
  const ok = async <T = Json>(
    response: Response | Promise<Response>,
    status = 200,
  ): Promise<T> => {
    const res = await response;
    if (res.status !== status) {
      throw new Error(`${res.status}: ${await res.text()}`);
    }
    return (await res.json()) as T;
  };

  const create = async (body: Json = {}, as: User = owner): Promise<Json> =>
    ok(
      cr(as, "POST", `/workspace/${workspace.id}`, {
        title: "Stronger bracket",
        reason: "Cracks under load",
        ...body,
      }),
      201,
    );
  const read = (id: string, as: User = owner) => ok(cr(as, "GET", `/${id}`));
  const move = (
    id: string,
    action: string,
    expectedStage: string,
    extra: Json = {},
    as: User = owner,
  ) => cr(as, "POST", `/${id}/stage`, { action, expectedStage, ...extra });
  const submit = (id: string, as: User = owner) =>
    move(
      id,
      "submit",
      "draft",
      { approval: { approverIds: [member.id], reason: "Please review" } },
      as,
    );
  const decide = async (changeRequest: Json, decision: string) => {
    const current = await read(changeRequest.id);
    const requestId = current.approval.requestId as string;
    expect(requestId).toBeTruthy();
    await ok(
      request(
        member,
        "POST",
        `/task-approval/task/${current.taskId}/decision`,
        { requestId, decision },
      ),
    );
  };
  const stageOf = async (id: string) => {
    const [row] = await db
      .select({ stage: changeRequestTable.stage })
      .from(changeRequestTable)
      .where(eq(changeRequestTable.id, id));
    return row?.stage;
  };
  /** Draft → in review → approved, through the task's approval. */
  const approve = async (id: string) => {
    await ok(submit(id));
    await decide({ id }, "approved");
    const stage = await eventually(
      () => stageOf(id),
      (value) => value === "approved",
    );
    expect(stage).toBe("approved");
  };
  const release = (id: string, idempotencyKey: string, as: User = owner) =>
    cr(as, "POST", `/${id}/release`, {
      expectedStage: "approved",
      acknowledgedWarnings: ALL_WARNINGS,
      idempotencyKey,
    });
  const addLine = (methodId: string, componentItemId: string) =>
    request(owner, "POST", `/items/method/${methodId}/lines`, {
      componentItemId,
      quantity: "2",
    });

  return {
    owner,
    member,
    viewer,
    workspace,
    each,
    item,
    request,
    cr,
    ok,
    create,
    read,
    move,
    submit,
    decide,
    stageOf,
    approve,
    release,
    addLine,
  };
}

async function methodsOf(itemId: string) {
  return db
    .select()
    .from(itemMethodTable)
    .where(eq(itemMethodTable.itemId, itemId));
}

describe("roles and visibility", () => {
  it("answers 403 while the Items app is off", async () => {
    const s = await scene({ appOn: false });
    const res = await s.cr(s.owner, "GET", `/workspace/${s.workspace.id}`);
    expect(res.status).toBe(403);
  });

  it("lets a viewer read, a member raise and work on, and only release rights release", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const denied = await s.cr(
      s.viewer,
      "POST",
      `/workspace/${s.workspace.id}`,
      {
        title: "Nope",
      },
    );
    expect(denied.status).toBe(403);

    const change = await s.create(
      { items: [{ itemId: bracket.id, changeType: "version" }] },
      s.member,
    );
    expect(change.stage).toBe("draft");
    expect(change.number).toMatch(/^CR-\d{4}$/);
    expect(change.items).toHaveLength(1);

    const asViewer = await s.read(change.id, s.viewer);
    expect(asViewer.allowedActions).toEqual([]);
    expect(
      (await s.cr(s.viewer, "PATCH", `/${change.id}`, { reason: "x" })).status,
    ).toBe(403);

    await s.approve(change.id);
    // A member holds change_request:update but not release.
    expect(
      (await s.release(change.id, "member-release-1", s.member)).status,
    ).toBe(403);
    expect(await s.stageOf(change.id)).toBe("approved");
  });

  it("hides another workspace's change requests behind 404", async () => {
    const s = await scene();
    const change = await s.create();
    const stranger = await createWorkspaceMember({ role: "owner" });
    for (const [method, path] of [
      ["GET", `/${change.id}`],
      ["GET", `/${change.id}/diff`],
      ["GET", `/${change.id}/impact`],
      ["POST", `/${change.id}/release`],
    ] as const) {
      const res = await s.cr(
        stranger.user,
        method,
        path,
        method === "POST"
          ? { expectedStage: "approved", idempotencyKey: "stranger-1" }
          : undefined,
      );
      expect(res.status).toBe(404);
    }
  });

  it("creates the Engineering changes project once, from its template", async () => {
    const s = await scene();
    const first = await s.create();
    const second = await s.create({ title: "Another change" });
    expect(second.projectId).toBe(first.projectId);
    expect(second.number).not.toBe(first.number);
  });
});

describe("items named on a change", () => {
  // Needs the regenerated migration: change_request_item.item_id restricts.
  it("refuses deleting an item a change request names, and keeps the line", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket", { revisionStatus: "draft" });
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    const refused = await s.request(
      s.owner,
      "DELETE",
      `/items/item/${bracket.id}`,
    );
    expect(refused.status).toBe(409);
    const lines = await db
      .select({ itemId: changeRequestItemTable.itemId })
      .from(changeRequestItemTable)
      .where(eq(changeRequestItemTable.changeRequestId, change.id));
    expect(lines).toEqual([{ itemId: bracket.id }]);
  });
});

describe("a task's change request", () => {
  it("answers the change a task carries, null for a plain task", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    const byTask = (as: User, taskId: string) =>
      s.cr(as, "GET", `/by-task/${taskId}`);
    const found = await s.ok(byTask(s.viewer, change.taskId));
    expect(found.changeRequest).toMatchObject({
      id: change.id,
      number: change.number,
      taskId: change.taskId,
      stage: "draft",
      items: [{ item: { id: bracket.id } }],
    });

    const [plain] = await db
      .insert(schema.taskTable)
      .values({
        projectId: change.projectId,
        title: "Order steel",
        status: "to-do",
        number: 900,
      })
      .returning();
    expect(await s.ok(byTask(s.viewer, plain?.id ?? ""))).toEqual({
      changeRequest: null,
    });

    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect([403, 404]).toContain(
      (await byTask(stranger, change.taskId)).status,
    );
    expect((await byTask(s.owner, "no-such-task")).status).toBe(404);
    // Nor through the task once its project is hidden from the reader.
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, change.projectId));
    expect([403, 404]).toContain(
      (await byTask(s.viewer, change.taskId)).status,
    );
  });
});

describe("categories", () => {
  it("adds, lists, renames and deletes one, keeping the change requests", async () => {
    const s = await scene();
    const list = `/workspace/${s.workspace.id}/categories`;
    const add = (as: User, name: string) =>
      s.cr(as, "POST", `/workspace/${s.workspace.id}/categories`, { name });
    expect((await add(s.member, "Cost")).status).toBe(403);
    await s.ok(add(s.owner, "Cost"));
    const { categories } = await s.ok(add(s.owner, " Safety "));
    expect(categories).toMatchObject([
      { name: "Cost", position: 0, inUse: 0 },
      { name: "Safety", position: 1, inUse: 0 },
    ]);
    expect((await add(s.owner, "safety")).status).toBe(409);
    const [cost, safety] = categories;

    const change = await s.create({ categoryId: safety.id });
    expect(change.category).toMatchObject({ id: safety.id, name: "Safety" });
    const read = await s.ok(s.cr(s.viewer, "GET", list));
    expect(read.categories.map((row: Json) => row.inUse)).toEqual([0, 1]);

    const one = `/categories/${safety.id}`;
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect((await s.cr(stranger, "GET", list)).status).toBe(403);
    for (const [method, body] of [
      ["PATCH", { name: "Mine" }],
      ["DELETE", undefined],
    ] as const) {
      expect((await s.cr(s.member, method, one, body)).status).toBe(403);
      expect((await s.cr(stranger, method, one, body)).status).toBe(404);
    }
    expect((await s.cr(s.owner, "PATCH", one, { name: "COST" })).status).toBe(
      409,
    );
    const renamed = await s.ok(
      s.cr(s.owner, "PATCH", `/categories/${safety.id}`, { name: "Safer" }),
    );
    expect(renamed.categories.map((row: Json) => row.name)).toEqual([
      "Cost",
      "Safer",
    ]);
    expect((await s.read(change.id)).category.name).toBe("Safer");

    const rest = await s.ok(
      s.cr(s.owner, "DELETE", `/categories/${safety.id}`),
    );
    expect(rest.categories.map((row: Json) => row.id)).toEqual([cost.id]);
    expect((await s.read(change.id)).category).toBeNull();
    expect((await s.cr(s.owner, "DELETE", one)).status).toBe(404);
  });

  it("stops at the most categories a workspace can have", async () => {
    const s = await scene();
    await db.insert(changeRequestCategoryTable).values(
      Array.from({ length: MAX_CATEGORIES }, (_, position) => ({
        workspaceId: s.workspace.id,
        name: `Category ${position}`,
        position,
      })),
    );
    const res = await s.cr(
      s.owner,
      "POST",
      `/workspace/${s.workspace.id}/categories`,
      { name: "One more" },
    );
    expect(res.status).toBe(409);
  });
});

describe("the freeze", () => {
  it("freezes items, drafts and the reason in review, but not the category", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    const draftId = change.items[0].draftMethod.id as string;

    // In draft the draft method takes lines.
    expect((await s.addLine(draftId, bolt.id)).status).toBe(200);
    await s.ok(s.submit(change.id));
    expect(await s.stageOf(change.id)).toBe("in_review");

    const added = await s.cr(s.owner, "POST", `/${change.id}/items`, {
      changeType: "version",
      itemId: bolt.id,
    });
    expect(added.status).toBe(409);
    expect(await added.json()).toMatchObject({ code: "CHANGE_FROZEN" });

    const reason = await s.cr(s.owner, "PATCH", `/${change.id}`, {
      reason: "Changed my mind",
    });
    expect(reason.status).toBe(409);

    const removed = await s.cr(
      s.owner,
      "DELETE",
      `/items/${change.items[0].id}`,
    );
    expect(removed.status).toBe(409);

    // The make-method lock reads the stage too.
    const line = await s.addLine(draftId, bolt.id);
    expect(line.status).toBe(409);
    expect(await line.json()).toMatchObject({ reason: "change_frozen" });

    // A draft owned by a change is never activated from the item.
    const activated = await s.request(
      s.owner,
      "POST",
      `/items/method/${draftId}/activate`,
      {},
    );
    expect(activated.status).toBe(409);

    // Back to draft thaws it.
    await s.ok(s.move(change.id, "back_to_draft", "in_review"));
    expect((await s.addLine(draftId, bolt.id)).status).toBe(200);
  });
});

describe("the approval gate", () => {
  it("refuses approve and release through the stage route", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    await s.ok(s.submit(change.id));
    const approve = await s.move(change.id, "approve", "in_review");
    expect(approve.status).toBe(400);
    const released = await s.move(change.id, "release", "in_review");
    expect(released.status).toBe(400);
    expect(await s.stageOf(change.id)).toBe("in_review");
  });

  it("needs at least one item, and approvers when no policy applies", async () => {
    const s = await scene();
    const empty = await s.create();
    const noItems = await s.submit(empty.id);
    expect(noItems.status).toBe(422);

    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    const noApprovers = await s.move(change.id, "submit", "draft");
    expect(noApprovers.status).toBe(422);
    expect(await noApprovers.json()).toMatchObject({
      code: "APPROVERS_REQUIRED",
    });
    expect(await s.stageOf(change.id)).toBe("draft");
  });

  it("moves to approved only when the task's approval is approved, and back to draft on changes requested", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });

    await s.ok(s.submit(change.id));
    await s.decide(change, "changes_requested");
    expect(
      await eventually(
        () => s.stageOf(change.id),
        (stage) => stage === "draft",
      ),
    ).toBe("draft");

    await s.approve(change.id);
    const detail = await s.read(change.id);
    expect(detail.approval.state).toBe("approved");
    expect(detail.allowedActions).toContain("release");
    expect(
      published.some(
        (event) =>
          event.type === "change_request.stage_changed" &&
          event.data.changeRequestId === change.id &&
          event.data.to === "approved",
      ),
    ).toBe(true);
  });

  it("ignores an approval of the task while the change request is a draft", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    // Asked on the task directly, outside the stage route.
    await s.ok(
      s.request(s.owner, "POST", `/task-approval/task/${change.taskId}`, {
        approverIds: [s.member.id],
        reason: "Side door",
      }),
    );
    const pending = await s.read(change.id);
    await s.ok(
      s.request(
        s.member,
        "POST",
        `/task-approval/task/${change.taskId}/decision`,
        { requestId: pending.approval.requestId, decision: "approved" },
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await s.stageOf(change.id)).toBe("draft");
  });
});

describe("what reviewers see and what stays still", () => {
  it("locks the files of a change's draft item in review, and opens them again in draft", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "revision" }],
    });
    const newItemId = change.items[0].newItem.id as string;
    const upload = async () =>
      (
        await s.request(
          s.owner,
          "POST",
          `/workspace/${s.workspace.id}/records/item/${newItemId}/files/upload`,
          { fileName: "swap.pdf", contentType: "application/pdf", size: 20 },
        )
      ).status;
    // Whether storage is set up here does not matter: only the lock does.
    expect(await upload()).not.toBe(409);
    await s.ok(s.submit(change.id));
    expect(await upload()).toBe(409);
    await s.ok(s.move(change.id, "back_to_draft", "in_review"));
    expect(await upload()).not.toBe(409);
  });

  it("sends a rejected change back to draft, where it can be sent again", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    await s.ok(s.submit(change.id));
    await s.decide(change, "rejected");
    expect(
      await eventually(
        () => s.stageOf(change.id),
        (stage) => stage === "draft",
      ),
    ).toBe("draft");
    const record = await s.ok(
      s.request(s.owner, "GET", `/task-approval/task/${change.taskId}`),
    );
    // The refusal stays as history; the change request asks again by submit.
    expect(record.current.status).toBe("rejected");
    // Moving it by hand now is a stale move: it is in draft already.
    expect((await s.move(change.id, "back_to_draft", "in_review")).status).toBe(
      409,
    );
    await s.ok(s.submit(change.id));
    expect(await s.stageOf(change.id)).toBe("in_review");
  });

  it("keeps who approved on a released change", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    await s.approve(change.id);
    const released = await s.ok(s.release(change.id, "approved-key-0001"));
    expect(released.changeRequest.approval.state).toBe("approved");
  });

  it("retires a first revision nobody released when the change releases the next one", async () => {
    const s = await scene();
    const bolt = await s.item("Bolt", {
      supply: "buy",
      revisionStatus: "draft",
    });
    const change = await s.create({
      items: [{ itemId: bolt.id, changeType: "revision" }],
    });
    const newItemId = change.items[0].newItem.id as string;
    await s.approve(change.id);
    await s.ok(s.release(change.id, "first-revision-0001"));
    const rows = await db
      .select({
        id: itemTable.id,
        status: itemTable.revisionStatus,
        current: itemTable.isCurrentRevision,
      })
      .from(itemTable)
      .where(inArray(itemTable.id, [bolt.id, newItemId]));
    expect(rows).toEqual(
      expect.arrayContaining([
        { id: bolt.id, status: "obsolete", current: false },
        { id: newItemId, status: "released", current: true },
      ]),
    );
  });

  it("refuses a new version of an item without a method, and lists changes across revisions", async () => {
    const s = await scene();
    const bolt = await s.item("Bolt", { supply: "buy" });
    await db.delete(itemMethodTable).where(eq(itemMethodTable.itemId, bolt.id));
    const change = await s.create();
    const version = await s.cr(s.owner, "POST", `/${change.id}/items`, {
      changeType: "version",
      itemId: bolt.id,
    });
    expect(version.status).toBe(422);

    const revised = await s.ok(
      s.cr(s.owner, "POST", `/${change.id}/items`, {
        changeType: "revision",
        itemId: bolt.id,
      }),
    );
    const newItemId = revised.items[0].newItem.id as string;
    for (const itemId of [bolt.id, newItemId]) {
      const list = await s.ok(
        s.cr(
          s.owner,
          "GET",
          `/workspace/${s.workspace.id}?stage=all&itemId=${itemId}`,
        ),
      );
      expect(list.changeRequests.map((row: Json) => row.id)).toEqual([
        change.id,
      ]);
    }
  });

  it("warns that a parent keeps the old revision", async () => {
    const s = await scene();
    const pump = await s.item("Pump");
    const shaft = await s.item("Shaft");
    await db.insert(itemMethodLineTable).values({
      workspaceId: s.workspace.id,
      methodId: pump.methodId,
      parentItemId: pump.id,
      componentItemId: shaft.id,
      quantity: "1",
      unitId: s.each.id,
      position: 0,
      lineType: "sub_assembly",
    });
    const change = await s.create({
      items: [{ itemId: shaft.id, changeType: "revision" }],
    });
    await s.approve(change.id);
    const check = await s.ok(
      s.cr(s.owner, "GET", `/${change.id}/release/check`),
    );
    expect(check.problems.map((problem: Json) => problem.code)).toContain(
      "change_request.parents_keep_old",
    );
  });
});

describe("compare-and-swap", () => {
  it("refuses a move made on a stage that is no longer current", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    await s.ok(s.submit(change.id));

    // Someone still looking at the draft.
    const stale = await s.move(change.id, "cancel", "draft");
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STATUS_CONFLICT" });
    expect(await s.stageOf(change.id)).toBe("in_review");

    await s.ok(s.move(change.id, "cancel", "in_review"));
    expect(await s.stageOf(change.id)).toBe("cancelled");
    await s.ok(s.move(change.id, "reopen", "cancelled"));
    expect(await s.stageOf(change.id)).toBe("draft");
  });

  it("lets only one of two concurrent releases through", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    await s.ok(s.addLine(change.items[0].draftMethod.id, bolt.id));
    await s.approve(change.id);

    const answers = await Promise.all([
      s.release(change.id, "race-key-aaaa"),
      s.release(change.id, "race-key-bbbb"),
    ]);
    const statuses = answers.map((res) => res.status).sort();
    expect(statuses).toEqual([200, 409]);
    const active = (await methodsOf(bracket.id)).filter(
      (method) => method.status === "active",
    );
    expect(active).toHaveLength(1);
  });
});

describe("release", () => {
  it("applies every item once, in order, and replays a repeat with the same key", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const plate = await s.item("Plate");
    const bolt = await s.item("Bolt", { supply: "buy" });
    const change = await s.create({
      items: [
        { itemId: bracket.id, changeType: "version" },
        { itemId: plate.id, changeType: "revision" },
      ],
    });
    const versionItem = change.items.find(
      (row: Json) => row.changeType === "version",
    );
    const revisionItem = change.items.find(
      (row: Json) => row.changeType === "revision",
    );
    expect(revisionItem.newItem).toBeTruthy();
    expect(revisionItem.newItem.revisionStatus).toBe("draft");
    await s.ok(s.addLine(versionItem.draftMethod.id, bolt.id));
    await s.ok(s.addLine(revisionItem.draftMethod.id, bolt.id));
    await s.approve(change.id);

    const first = await s.ok(s.release(change.id, "release-key-0001"));
    expect(first.replayed).toBe(false);
    expect(first.changeRequest.stage).toBe("released");
    expect(first.changeRequest.releaseProgress).toEqual({
      released: 2,
      total: 2,
    });

    // The draft version is active, the old one archived, and no longer owned.
    const bracketMethods = await methodsOf(bracket.id);
    const active = bracketMethods.filter((m) => m.status === "active");
    expect(active).toHaveLength(1);
    expect(active[0]?.id).toBe(versionItem.draftMethod.id);
    expect(active[0]?.changeId).toBeNull();
    expect(bracketMethods.find((m) => m.id === bracket.methodId)?.status).toBe(
      "archived",
    );

    // The new revision is released and current; the old one is not.
    const [newRevision] = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, revisionItem.newItem.id));
    expect(newRevision?.revisionStatus).toBe("released");
    expect(newRevision?.isCurrentRevision).toBe(true);
    const [oldRevision] = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, plate.id));
    expect(oldRevision?.isCurrentRevision).toBe(false);

    const activations = published.filter(
      (event) => event.type === "item_method.activated",
    ).length;
    const releases = published.filter(
      (event) => event.type === "change_request.released",
    ).length;
    expect(releases).toBe(1);

    const again = await s.ok(s.release(change.id, "release-key-0001"));
    expect(again.replayed).toBe(true);
    expect(again.changeRequest.stage).toBe("released");
    expect(
      published.filter((event) => event.type === "item_method.activated")
        .length,
    ).toBe(activations);
    expect(
      published.filter((event) => event.type === "change_request.released")
        .length,
    ).toBe(1);

    // A new key is a new request, on a stage that moved on.
    const other = await s.release(change.id, "release-key-0002");
    expect(other.status).toBe(409);
    expect(await other.json()).toMatchObject({ code: "STATUS_CONFLICT" });

    // Released is final.
    const reopened = await s.move(change.id, "back_to_draft", "released");
    expect(reopened.status).toBe(409);
  });

  it("asks to acknowledge warnings first, and never releases on a block", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    await s.approve(change.id);

    const check = await s.ok(
      s.cr(s.owner, "GET", `/${change.id}/release/check`),
    );
    expect(check.problems.map((problem: Json) => problem.code)).toContain(
      "change_request.draft_unchanged",
    );

    const unacknowledged = await s.cr(
      s.owner,
      "POST",
      `/${change.id}/release`,
      {
        expectedStage: "approved",
        idempotencyKey: "warn-key-0001",
      },
    );
    expect(unacknowledged.status).toBe(409);
    expect(await unacknowledged.json()).toMatchObject({
      code: "PREFLIGHT_WARNINGS",
    });
    expect(await s.stageOf(change.id)).toBe("approved");

    // A draft that disappears blocks the release.
    await db
      .delete(itemMethodTable)
      .where(eq(itemMethodTable.id, change.items[0].draftMethod.id));
    const blocked = await s.release(change.id, "warn-key-0002");
    expect(blocked.status).toBe(422);
    expect(await s.stageOf(change.id)).toBe("approved");
  });
});

describe("new parts before release", () => {
  it("keeps a change's new part off tasks and other BOMs until the change is released", async () => {
    const s = await scene();
    const top = await s.item("Top assembly");
    const change = await s.create();
    const added = await s.ok(
      s.cr(s.owner, "POST", `/${change.id}/items`, {
        changeType: "new_part",
        // The fixtures' own numbers bypass the item sequence.
        newPart: { name: "Gusset", number: "NEW-1", supply: "buy" },
      }),
    );
    const newPart = added.items.find(
      (row: Json) => row.changeType === "new_part",
    ).newItem;
    expect(newPart).toBeTruthy();
    const [stored] = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, newPart.id));
    expect(stored?.active).toBe(false);
    expect(stored?.createdByChangeId).toBe(change.id);

    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Build the frame",
        status: "to-do",
        columnId: columns.todo.id,
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();
    if (!task) throw new Error("no task");

    const linked = await s.request(s.owner, "PUT", `/items/task/${task.id}`, {
      items: [{ itemId: newPart.id }],
    });
    expect(linked.status).toBe(422);
    const body = await linked.json();
    expect(body.problems.map((problem: Json) => problem.code)).toContain(
      "item_unreleased_new",
    );

    // Another item's draft may not use it either.
    const draft = await s.ok(
      s.request(s.owner, "POST", `/items/item/${top.id}/methods`, {}),
    );
    const line = await s.addLine(draft.method.id, newPart.id);
    expect(line.status).not.toBe(200);

    // After release it is an ordinary, active item.
    await s.approve(change.id);
    await s.ok(s.release(change.id, "new-part-key-0001"));
    const [released] = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, newPart.id));
    expect(released?.active).toBe(true);
    expect(released?.revisionStatus).toBe("released");
    const relinked = await s.request(s.owner, "PUT", `/items/task/${task.id}`, {
      items: [{ itemId: newPart.id }],
    });
    expect(relinked.status).toBe(200);
  });

  it("discards a removed item's drafts, and a deleted change request's", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    const draftId = change.items[0].draftMethod.id as string;
    await s.ok(s.cr(s.owner, "DELETE", `/items/${change.items[0].id}`));
    expect(
      (await methodsOf(bracket.id)).some((method) => method.id === draftId),
    ).toBe(false);

    const second = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    const secondDraft = second.items[0].draftMethod.id as string;
    await s.ok(s.cr(s.owner, "DELETE", `/${second.id}`));
    expect(
      (await methodsOf(bracket.id)).some((method) => method.id === secondDraft),
    ).toBe(false);
    const rows = await db
      .select()
      .from(changeRequestTable)
      .where(
        and(
          eq(changeRequestTable.workspaceId, s.workspace.id),
          eq(changeRequestTable.id, second.id),
        ),
      );
    expect(rows).toHaveLength(0);
  });
});

/** Adds a new part to a change; returns the new item's id. */
async function addNewPart(
  s: Awaited<ReturnType<typeof scene>>,
  changeId: string,
  name: string,
  itemId?: string,
) {
  const detail = await s.ok(
    s.cr(s.owner, "POST", `/${changeId}/items`, {
      changeType: "new_part",
      ...(itemId ? { itemId } : {}),
      newPart: {
        name,
        // The fixtures' own numbers bypass the item sequence.
        number: "NEW-1",
        supply: "buy",
        unitId: s.each.id,
      },
    }),
  );
  const row = detail.items.find((item: Json) => item.changeType === "new_part");
  return row.newItem.id as string;
}

describe("approval policy and the submit's own request", () => {
  const policy = (workspaceId: string, approverUserIds: string[]) =>
    db.insert(approvalPolicyTable).values({
      workspaceId,
      recordType: "change_request",
      name: "Change board",
      approverUserIds,
    });
  const storedRequestId = async (id: string) => {
    const [row] = await db
      .select({ requestId: changeRequestTable.approvalRequestId })
      .from(changeRequestTable)
      .where(eq(changeRequestTable.id, id));
    return row?.requestId ?? null;
  };

  it("refuses approvers named by the submitter while a policy covers change requests", async () => {
    const s = await scene();
    await policy(s.workspace.id, [s.member.id]);
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    // The submitter names a friendly approver: refused, the policy decides.
    const named = await s.submit(change.id);
    expect(named.status).toBe(422);
    expect(await named.json()).toMatchObject({
      code: "APPROVAL_POLICY_APPLIES",
    });
    expect(await s.stageOf(change.id)).toBe("draft");

    await s.ok(s.move(change.id, "submit", "draft"));
    expect(await s.stageOf(change.id)).toBe("in_review");
    const detail = await s.read(change.id);
    expect(await storedRequestId(change.id)).toBe(detail.approval.requestId);
    await s.decide(change, "approved");
    expect(
      await eventually(
        () => s.stageOf(change.id),
        (stage) => stage === "approved",
      ),
    ).toBe("approved");
  });

  it("never reuses a pending request the policy did not open", async () => {
    const s = await scene();
    await policy(s.workspace.id, [s.member.id]);
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    // Opened on the task in draft, outside the policy.
    await s.ok(
      s.request(s.owner, "POST", `/task-approval/task/${change.taskId}`, {
        approverIds: [s.member.id],
        reason: "Side door",
      }),
    );
    const submitted = await s.move(change.id, "submit", "draft");
    expect(submitted.status).toBe(409);
    expect(await s.stageOf(change.id)).toBe("draft");
    expect(await storedRequestId(change.id)).toBeNull();
  });

  it("moves the stage only on the request the submit opened, and keeps the generic routes out while in review", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    await s.ok(s.submit(change.id));
    const own = await storedRequestId(change.id);
    expect(own).toBeTruthy();

    const asked = await s.request(
      s.owner,
      "POST",
      `/task-approval/task/${change.taskId}`,
      { approverIds: [s.member.id], reason: "Side door" },
    );
    expect(asked.status).toBe(409);
    expect(await asked.text()).toContain("change request in review");
    const withdrawn = await s.request(
      s.owner,
      "POST",
      `/task-approval/task/${change.taskId}/cancel`,
      { requestId: own },
    );
    expect(withdrawn.status).toBe(409);

    // Another request on the task (the round ended some other way): its
    // approval is not the change request's.
    await db
      .update(taskApprovalRequestTable)
      .set({ status: "cancelled" })
      .where(eq(taskApprovalRequestTable.id, own as string));
    const otherId = await requestApprovalController({
      taskId: change.taskId,
      userId: s.owner.id,
      approverIds: [s.member.id],
      reason: "Another round",
    });
    await s.ok(
      s.request(
        s.member,
        "POST",
        `/task-approval/task/${change.taskId}/decision`,
        { requestId: otherId, decision: "approved" },
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await s.stageOf(change.id)).toBe("in_review");
  });
});

describe("restricted projects and restricted files", () => {
  it("writes the task's project into audit entries, so restricted readers never see them", async () => {
    const s = await scene();
    const change = await s.create();
    const entry = await eventually(
      async () =>
        (
          await db
            .select()
            .from(auditLogTable)
            .where(
              and(
                eq(auditLogTable.action, "change_request.created"),
                eq(auditLogTable.targetId, change.id),
              ),
            )
        )[0],
      (row) => Boolean(row),
    );
    expect(entry?.metadata).toMatchObject({ projectId: change.projectId });
  });

  it("leaves files the caller can't open out of the diff", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create();
    const newItemId = await addNewPart(s, change.id, "Bracket v2", bracket.id);
    for (const [fileName, readRoles] of [
      ["open.pdf", [] as string[]],
      ["secret.pdf", ["admin"]],
    ] as const) {
      const [file] = await db
        .insert(recordAttachmentTable)
        .values({
          workspaceId: s.workspace.id,
          recordType: "item",
          recordId: newItemId,
          objectKey: `workspace/${s.workspace.id}/records/item/${newItemId}/${fileName}`,
          fileName,
          mimeType: "application/pdf",
          size: 10,
          createdBy: s.owner.id,
        })
        .returning();
      if (!file) throw new Error("no file");
      await db.insert(itemFileMetaTable).values({
        fileId: file.id,
        workspaceId: s.workspace.id,
        readRoles: [...readRoles],
      });
    }
    const labels = async (as: User) => {
      const diff = await s.ok(s.cr(as, "GET", `/${change.id}/diff`));
      return diff.items[0].files.map((row: Json) => row.label).sort();
    };
    expect(await labels(s.owner)).toEqual(["open.pdf", "secret.pdf"]);
    expect(await labels(s.member)).toEqual(["open.pdf"]);
  });

  it("draws the stored copy for any reader, not with the releaser's rights", async () => {
    const s = await scene();
    const { project: own } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const { project: other } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(inArray(schema.projectTable.id, [own.id, other.id]));
    const viewer = await storedCopyViewer(s.workspace.id, own.id);
    expect([...viewer.hiddenProjectIds]).toEqual([other.id]);
    // No role, so a file with read roles never reaches the copy.
    const role = await memberRole(viewer.userId, s.workspace.id);
    expect(canReadFile({ readRoles: ["admin"], writeRoles: [] }, role)).toBe(
      false,
    );
    expect(canReadFile({ readRoles: [], writeRoles: [] }, role)).toBe(true);
  });

  it("keeps a stored summary PDF from readers without item_method:read", async () => {
    const s = await scene();
    const change = await s.create();
    // Viewers here may read change requests, but not make methods.
    const { item_method: _omit, ...viewerRights } = defaultRolePayloads.viewer;
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspace.id,
      role: "viewer",
      permission: JSON.stringify(viewerRights),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const [stored] = await db
      .insert(recordAttachmentTable)
      .values({
        workspaceId: s.workspace.id,
        recordType: "change_request",
        recordId: change.id,
        objectKey: `workspace/${s.workspace.id}/records/change_request/${change.id}/summary.pdf`,
        fileName: "summary.pdf",
        mimeType: "application/pdf",
        size: 10,
        kind: "pdf",
        createdBy: s.owner.id,
      })
      .returning();
    if (!stored) throw new Error("no file");
    const base = `/workspace/${s.workspace.id}`;
    const listed = async (as: User) =>
      (
        await s.ok(
          s.request(
            as,
            "GET",
            `${base}/records/change_request/${change.id}/files`,
          ),
        )
      ).files.map((file: Json) => file.id);
    expect(await listed(s.member)).toEqual([stored.id]);
    expect(await listed(s.viewer)).toEqual([]);
    const download = await s.request(
      s.viewer,
      "GET",
      `${base}/record-files/${stored.id}`,
    );
    expect(download.status).toBe(404);
    const library = await s.ok(s.request(s.viewer, "GET", `${base}/files`));
    expect(library.entries.map((entry: Json) => entry.file.id)).not.toContain(
      stored.id,
    );
  });
});

describe("purging a change request's task", () => {
  it("leaves none of its records, drafts or new parts behind", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    const draftId = change.items[0].draftMethod.id as string;
    const newItemId = await addNewPart(s, change.id, "Spacer");
    const ws = s.workspace.id;
    const entityId = `change_request:${change.id}`;
    await db.insert(favoriteTable).values({
      userId: s.owner.id,
      workspaceId: ws,
      entityType: "app_record",
      entityId,
    });
    await db.insert(recentVisitTable).values({
      userId: s.owner.id,
      workspaceId: ws,
      entityType: "app_record",
      entityId,
    });
    const other = await createProjectFixture({ workspaceId: ws });
    const [linked] = await db
      .insert(schema.taskTable)
      .values({
        projectId: other.project.id,
        title: "Linked",
        status: "to-do",
        columnId: other.columns.todo.id,
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();
    if (!linked) throw new Error("no task");
    await db.insert(recordTaskLinkTable).values({
      workspaceId: ws,
      recordType: "change_request",
      recordId: change.id,
      taskId: linked.id,
    });
    const objectKey = `workspace/${ws}/records/change_request/${change.id}/evidence.pdf`;
    await db.insert(recordAttachmentTable).values({
      workspaceId: ws,
      recordType: "change_request",
      recordId: change.id,
      objectKey,
      fileName: "evidence.pdf",
      mimeType: "application/pdf",
      size: 10,
      createdBy: s.owner.id,
    });
    await db.insert(recordTagTable).values({
      workspaceId: ws,
      recordType: "change_request",
      recordId: change.id,
      name: "urgent",
    });
    await db.insert(recordCommentTable).values({
      workspaceId: ws,
      recordType: "change_request",
      recordId: change.id,
      userId: s.owner.id,
      content: "Check it",
    });

    await s.ok(s.request(s.owner, "DELETE", `/task/${change.taskId}`));
    await s.ok(s.request(s.owner, "DELETE", `/trash/task/${change.taskId}`));

    const ofChange = <
      T extends
        | typeof recordEventTable
        | typeof recordTaskLinkTable
        | typeof recordAttachmentTable
        | typeof recordTagTable
        | typeof recordCommentTable,
    >(
      table: T,
    ) =>
      db
        .select()
        .from(table as typeof recordEventTable)
        .where(
          and(
            eq((table as typeof recordEventTable).recordType, "change_request"),
            eq((table as typeof recordEventTable).recordId, change.id),
          ),
        );
    expect(
      await db
        .select()
        .from(changeRequestTable)
        .where(eq(changeRequestTable.id, change.id)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(changeRequestItemTable)
        .where(eq(changeRequestItemTable.changeRequestId, change.id)),
    ).toHaveLength(0);
    for (const table of [
      recordEventTable,
      recordTaskLinkTable,
      recordAttachmentTable,
      recordTagTable,
      recordCommentTable,
    ]) {
      expect(await ofChange(table)).toHaveLength(0);
    }
    expect(
      await db
        .select()
        .from(favoriteTable)
        .where(eq(favoriteTable.entityId, entityId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(recentVisitTable)
        .where(eq(recentVisitTable.entityId, entityId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(storageUploadTable)
        .where(eq(storageUploadTable.objectKey, objectKey)),
    ).toHaveLength(1);
    // Its drafts go with it: the draft method and the unreleased new part.
    expect(
      (await methodsOf(bracket.id)).some((method) => method.id === draftId),
    ).toBe(false);
    expect(
      await db.select().from(itemTable).where(eq(itemTable.id, newItemId)),
    ).toHaveLength(0);
    // The released item and its active method stay.
    expect(
      (await methodsOf(bracket.id)).some(
        (method) => method.status === "active",
      ),
    ).toBe(true);
  });
});

describe("items a change request owns, and hidden task counts", () => {
  it("freezes a change's new part in review and approved, on single and bulk edits", async () => {
    const s = await scene();
    const change = await s.create();
    const newItemId = await addNewPart(s, change.id, "Spacer");
    const rename = (name: string) =>
      s.request(s.owner, "PATCH", `/items/item/${newItemId}`, { name });
    const bulk = () =>
      s.request(
        s.owner,
        "POST",
        `/items/workspace/${s.workspace.id}/bulk-update`,
        { itemIds: [newItemId], supply: "make" },
      );
    expect((await rename("Spacer A")).status).toBe(200);

    await s.ok(s.submit(change.id));
    const frozen = await rename("Spacer B");
    expect(frozen.status).toBe(409);
    expect(await frozen.json()).toMatchObject({ code: "CHANGE_FROZEN" });
    const frozenBulk = await bulk();
    expect(frozenBulk.status).toBe(409);
    expect(await frozenBulk.json()).toMatchObject({ code: "CHANGE_FROZEN" });
    const frozenDelete = await s.request(
      s.owner,
      "DELETE",
      `/items/item/${newItemId}`,
    );
    expect(frozenDelete.status).toBe(409);
    expect(await frozenDelete.json()).toMatchObject({ code: "CHANGE_FROZEN" });

    await s.decide(change, "approved");
    await eventually(
      () => s.stageOf(change.id),
      (stage) => stage === "approved",
    );
    expect((await rename("Spacer C")).status).toBe(409);

    await s.ok(s.move(change.id, "back_to_draft", "approved"));
    expect((await rename("Spacer D")).status).toBe(200);
  });

  it("counts only tasks the reader can see on the item", async () => {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, project.id));
    await db.insert(projectMemberTable).values({
      projectId: project.id,
      userId: s.owner.id,
      role: "member",
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Secret build",
        status: "to-do",
        columnId: columns.todo.id,
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();
    if (!task) throw new Error("no task");
    await s.ok(
      s.request(s.owner, "PUT", `/items/task/${task.id}`, {
        items: [{ itemId: bracket.id }],
      }),
    );
    const count = async (as: User) =>
      (await s.ok(s.request(as, "GET", `/items/item/${bracket.id}`))).taskCount;
    expect(await count(s.owner)).toBe(1);
    expect(await count(s.member)).toBe(0);
  });
});

describe("a change request's own new parts in its drafts", () => {
  const lineOf = async (methodId: string, componentItemId: string) =>
    (
      await db
        .select()
        .from(itemMethodLineTable)
        .where(
          and(
            eq(itemMethodLineTable.methodId, methodId),
            eq(itemMethodLineTable.componentItemId, componentItemId),
          ),
        )
    )[0];

  async function sceneWithParts() {
    const s = await scene();
    const bracket = await s.item("Bracket");
    const change = await s.create({
      items: [{ itemId: bracket.id, changeType: "version" }],
    });
    const draftId = change.items[0].draftMethod.id as string;
    // Two new parts: a made sub-assembly and a bought part inside it.
    for (const newPart of [
      { name: "Gusset", number: "NEW-1", supply: "make" },
      { name: "Rivet", number: "NEW-2", supply: "buy" },
    ]) {
      await s.ok(
        s.cr(s.owner, "POST", `/${change.id}/items`, {
          changeType: "new_part",
          newPart: { ...newPart, unitId: s.each.id },
        }),
      );
    }
    const detail = await s.read(change.id);
    const added = (number: string) => {
      const row = detail.items.find(
        (item: Json) => item.newItem?.number === number,
      );
      return {
        itemId: row.newItem.id as string,
        methodId: (row.draftMethod?.id ?? "") as string,
      };
    };
    return {
      s,
      bracket,
      change,
      draftId,
      gusset: added("NEW-1"),
      rivet: added("NEW-2"),
    };
  }

  it("lets the change's drafts use them, offers them in the picker, and releases them together", async () => {
    const { s, bracket, change, draftId, gusset, rivet } =
      await sceneWithParts();
    await s.ok(s.addLine(draftId, gusset.itemId));
    await s.ok(s.addLine(gusset.methodId, rivet.itemId));

    // Another change request's draft may not use them.
    const other = await s.create({
      items: [{ itemId: (await s.item("Frame")).id, changeType: "version" }],
    });
    const refused = await s.addLine(
      other.items[0].draftMethod.id,
      gusset.itemId,
    );
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain("not released yet");

    // Nor may a copy carry them out of the change.
    const frame = await s.item("Copy target");
    const copy = await s.request(
      s.owner,
      "POST",
      `/items/method/${draftId}/copy`,
      { toItemId: frame.id },
    );
    expect(copy.status).toBe(422);

    const list = async (query: string) =>
      (
        await s.ok(
          s.request(
            s.owner,
            "GET",
            `/items/workspace/${s.workspace.id}${query}`,
          ),
        )
      ).items.map((row: Json) => row.number);
    expect(await list("")).not.toContain("NEW-1");
    expect(await list(`?changeId=${change.id}`)).toEqual(
      expect.arrayContaining(["NEW-1", "NEW-2", bracket.number]),
    );

    // The draft's structure walks through the new part's own draft.
    const bom = await s.ok(
      s.request(
        s.owner,
        "GET",
        `/items/item/${bracket.id}/bom?methodId=${draftId}`,
      ),
    );
    expect(bom.nodes.map((node: Json) => node.number)).toEqual([
      "NEW-1",
      "NEW-2",
    ]);

    await s.approve(change.id);
    await s.ok(s.release(change.id, "own-parts-key-0001"));
    const items = await db
      .select()
      .from(itemTable)
      .where(inArray(itemTable.id, [gusset.itemId, rivet.itemId]));
    expect(
      items.every((row) => row.active && row.revisionStatus === "released"),
    ).toBe(true);
    expect(
      (await methodsOf(bracket.id)).find((row) => row.id === draftId)?.status,
    ).toBe("active");
    expect((await methodsOf(gusset.itemId))[0]?.status).toBe("active");
    // The parent's line points at the method released with it.
    expect((await lineOf(draftId, gusset.itemId))?.componentMethodId).toBe(
      gusset.methodId,
    );
  });

  it("deletes the change with every part it made, though they use each other", async () => {
    const { s, change, draftId, gusset, rivet } = await sceneWithParts();
    await s.ok(s.addLine(draftId, gusset.itemId));
    await s.ok(s.addLine(gusset.methodId, rivet.itemId));
    await s.ok(s.cr(s.owner, "DELETE", `/${change.id}`));
    expect(
      await db
        .select({ id: itemTable.id })
        .from(itemTable)
        .where(inArray(itemTable.id, [gusset.itemId, rivet.itemId])),
    ).toEqual([]);
  });
});
