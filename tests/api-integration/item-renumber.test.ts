import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  itemTable,
  recordEventTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// A new part number for an item and every revision of it, in one step.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = (await addWorkspaceMember(workspace.id, "member")) as User;
  const viewer = (await addWorkspaceMember(workspace.id, "viewer")) as User;
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "items",
    enabled: true,
    enabledBy: owner.id,
  });
  const { app } = createApp();
  const call = async (as: User, method: string, path: string, body?: Json) => {
    mockAuthenticatedSession(as);
    const res = await app.request(`/api/items${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text);
    } catch {
      // Plain-text errors.
    }
    return { status: res.status, text, json };
  };
  const create = async (body: Json) => {
    const res = await call(
      owner as User,
      "POST",
      `/workspace/${workspace.id}`,
      {
        kind: "part",
        ...body,
      },
    );
    expect(res.status, res.text).toBe(200);
    return res.json;
  };
  return { owner: owner as User, member, viewer, workspace, call, create };
}

describe("renumbering an item", () => {
  it("renames every revision, writes history and refuses a taken number", async () => {
    const s = await scene();
    const bracket = await s.create({ name: "Bracket", number: "BR-1" });
    await s.create({ name: "Bolt", number: "BOLT-1" });
    // An older revision of the bracket shares its number.
    const [older] = await db
      .insert(itemTable)
      .values({
        workspaceId: s.workspace.id,
        number: "BR-1",
        revision: "A",
        isCurrentRevision: false,
        kind: "part",
        name: "Bracket",
        unitId: bracket.unit?.id ?? bracket.unitId,
      })
      .returning();

    const viewer = await s.call(
      s.viewer,
      "POST",
      `/item/${bracket.id}/renumber`,
      {
        number: "BR-2",
      },
    );
    expect(viewer.status).toBe(403);
    const taken = await s.call(
      s.member,
      "POST",
      `/item/${bracket.id}/renumber`,
      {
        number: "bolt-1",
      },
    );
    expect(taken.status).toBe(409);
    const empty = await s.call(
      s.member,
      "POST",
      `/item/${bracket.id}/renumber`,
      {
        number: "  ",
      },
    );
    expect(empty.status).toBe(400);

    const done = await s.call(
      s.member,
      "POST",
      `/item/${bracket.id}/renumber`,
      {
        number: " BR-200 ",
      },
    );
    expect(done.status, done.text).toBe(200);
    expect(done.json.number).toBe("BR-200");
    const family = await db
      .select({ id: itemTable.id, number: itemTable.number })
      .from(itemTable)
      .where(eq(itemTable.workspaceId, s.workspace.id));
    expect(
      family.filter((row) => row.id === bracket.id || row.id === older?.id),
    ).toEqual(
      expect.arrayContaining([
        { id: bracket.id, number: "BR-200" },
        { id: older?.id, number: "BR-200" },
      ]),
    );
    const history = await db
      .select({ changes: recordEventTable.changes })
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.recordId, bracket.id),
          eq(recordEventTable.action, "renumbered"),
        ),
      );
    expect(history).toEqual([
      { changes: { number: { from: "BR-1", to: "BR-200" } } },
    ]);
    // The same number again changes nothing.
    const again = await s.call(
      s.member,
      "POST",
      `/item/${bracket.id}/renumber`,
      {
        number: "BR-200",
      },
    );
    expect(again.status).toBe(200);
  });
});
