import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import { workspaceAppTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The account code of each kind of cost: kept in the costing settings by
// whoever manages them, and written in the last column of both export files.

type User = typeof schema.userTable.$inferSelect;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "costing",
    enabled: true,
    enabledBy: owner.id,
  });
  const { app } = createApp();
  const call = (as: User, method: string, path: string, body?: unknown) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const w = `/costing/workspace/${workspace.id}`;
  return { owner, admin, member, project, call, w };
}

const lines = (csv: string) => csv.replace("\uFEFF", "").trim().split("\r\n");

describe("account codes in the cost export", () => {
  it("are set by settings managers and written on every export line", async () => {
    const s = await scene();
    const saved = await s.call(s.admin, "PUT", `${s.w}/settings`, {
      accountCodes: { expense: "6200", labour: "5100 LAB" },
    });
    expect(saved.status).toBe(200);
    expect((await saved.json()).accountCodes).toEqual({
      labour: "5100 LAB",
      expense: "6200",
    });
    // Nobody else changes them; a formula never gets in.
    expect(
      (
        await s.call(s.member, "PUT", `${s.w}/settings`, {
          accountCodes: { expense: "1" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await s.call(s.admin, "PUT", `${s.w}/settings`, {
          accountCodes: { expense: "=SUM(A1)" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await s.call(s.admin, "PUT", `${s.w}/settings`, {
          accountCodes: { wages: "1" },
        })
      ).status,
    ).toBe(400);
    // Every member reads them, as the rest of the settings.
    const read = await s.call(s.member, "GET", `${s.w}/settings`);
    expect((await read.json()).accountCodes.expense).toBe("6200");

    // One approved expense to export.
    const created = await s.call(
      s.admin,
      "POST",
      `/costing/project/${s.project.id}/expenses`,
      { description: "Gloves", amountMinor: 1999, entryDate: "2026-03-12" },
    );
    const expense = (await created.json()) as { id: string };
    expect(
      (
        await s.call(
          s.owner,
          "POST",
          `/costing/expense/${expense.id}/approve`,
          {},
        )
      ).status,
    ).toBe(200);

    for (const format of ["detail", "summary"] as const) {
      const res = await s.call(s.owner, "POST", `${s.w}/exports`, {
        from: "2026-03-01",
        to: "2026-03-31",
        format,
      });
      expect(res.status).toBe(200);
      const [header, first] = lines(await res.text());
      expect(header?.endsWith('"account_code"')).toBe(true);
      expect(first?.endsWith('"6200"')).toBe(true);
    }

    // Removing a code empties the column.
    await s.call(s.admin, "PUT", `${s.w}/settings`, {
      accountCodes: { expense: null },
    });
    const after = await s.call(s.owner, "POST", `${s.w}/exports`, {
      from: "2026-03-01",
      to: "2026-03-31",
      format: "summary",
    });
    const [, row] = lines(await after.text());
    expect(row?.endsWith('"USD",""')).toBe(true);
    const kept = await s.call(s.member, "GET", `${s.w}/settings`);
    expect((await kept.json()).accountCodes).toEqual({ labour: "5100 LAB" });
  });
});
