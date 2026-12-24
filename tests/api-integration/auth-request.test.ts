import { eq, like } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  invitationTable,
  verificationTable,
  workspaceRoleTable,
  workspaceTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { authClient } from "./helpers/audit-log";
import {
  adminRequest,
  authPost,
  resetInstanceState,
  signUpWithSession,
  unlockSignUpSettings,
} from "./helpers/instance-admin";

// What Better Auth leaves open: two requests at the same moment, and a
// sign-in provider that doesn't answer.

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  unlockSignUpSettings();
});

async function scene() {
  const client = authClient();
  const owner = await client.signup("Owen");
  const workspace = await client.ok<{ id: string }>(
    "/organization/create",
    { name: "Once Co", slug: `once-${owner.id.slice(0, 8).toLowerCase()}` },
    owner.cookie,
  );
  /** The same call five times at once: how each was answered. */
  const atOnce = async (path: string, body: object) => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => client.call(path, body, owner.cookie)),
    );
    return Promise.all(
      responses.map(async (response) => ({
        status: response.status,
        body: (await response.json()) as { message?: string },
      })),
    );
  };
  return { ...client, owner, workspaceId: workspace.id, atOnce };
}

function expectOneWinner(
  answers: { status: number; body: { message?: string } }[],
  message: RegExp,
) {
  expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
  const others = answers.filter(({ status }) => status !== 200);
  expect(others).toHaveLength(4);
  // One that arrives just after the winner gets Better Auth's own 400.
  for (const { status } of others) expect([400, 409]).toContain(status);
  for (const { body } of others) expect(body.message).toMatch(message);
}

describe("the same thing made twice at once", () => {
  it("makes one role of a name", async () => {
    const s = await scene();
    const role = {
      organizationId: s.workspaceId,
      role: "Planner",
      permission: { task: ["read"] },
    };
    expectOneWinner(
      await s.atOnce("/organization/create-role", role),
      /already (?:has a role|taken)/,
    );
    const rows = await db
      .select()
      .from(workspaceRoleTable)
      .where(eq(workspaceRoleTable.workspaceId, s.workspaceId));
    expect(rows.filter((row) => row.role === "planner")).toHaveLength(1);

    // One that comes later gets Better Auth's own answer, and no lease stays.
    const again = await s.call(
      "/organization/create-role",
      role,
      s.owner.cookie,
    );
    expect(again.status).toBe(400);
    expect(
      await db
        .select()
        .from(verificationTable)
        .where(like(verificationTable.id, "once:%")),
    ).toHaveLength(0);
  });

  it("makes one open invitation for an address", async () => {
    const s = await scene();
    const invite = {
      organizationId: s.workspaceId,
      email: "new@example.com",
      role: "member",
    };
    expectOneWinner(
      await s.atOnce("/organization/invite-member", invite),
      /already (?:has an open invitation|invited)/,
    );
    expect(await db.select().from(invitationTable)).toHaveLength(1);
    // Sending it again still works.
    await s.ok(
      "/organization/invite-member",
      { ...invite, resend: true },
      s.owner.cookie,
    );
  });

  it("makes one workspace with a short name", async () => {
    const s = await scene();
    expectOneWinner(
      await s.atOnce("/organization/create", { name: "Twin", slug: "twin" }),
      /already (?:exists|taken)/,
    );
    expect(
      await db
        .select()
        .from(workspaceTable)
        .where(eq(workspaceTable.slug, "twin")),
    ).toHaveLength(1);
  });

  it("takes over a lease a stopped server left", async () => {
    const s = await scene();
    const id = `once:/api/auth/organization/create-role:${s.workspaceId}:buyer`;
    const past = new Date(Date.now() - 1000);
    await db
      .insert(verificationTable)
      .values({ id, identifier: id, value: "lease", expiresAt: past });
    await s.ok(
      "/organization/create-role",
      {
        organizationId: s.workspaceId,
        role: "buyer",
        permission: { task: ["read"] },
      },
      s.owner.cookie,
    );
  });
});

describe("a lease is only for someone who may make the thing", () => {
  it("leaves nothing behind and holds nobody up otherwise", async () => {
    const s = await scene();
    const outsider = await s.signup("Olga");
    const body = {
      organizationId: s.workspaceId,
      role: "buyer",
      permission: { task: ["read"] },
    };
    const id = `once:/api/auth/organization/create-role:${s.workspaceId}:buyer`;
    // An old lease shows whether anyone reached the table: taking one over
    // rewrites it, and giving it back deletes it.
    await db.insert(verificationTable).values({
      id,
      identifier: id,
      value: "old",
      expiresAt: new Date(Date.now() - 1000),
    });
    for (const cookie of [
      "better-auth.session_token=made-up.signature",
      outsider.cookie,
    ]) {
      const refused = await s.call("/organization/create-role", body, cookie);
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(refused.status).not.toBe(409);
      const [row] = await db
        .select({ value: verificationTable.value })
        .from(verificationTable)
        .where(eq(verificationTable.id, id));
      expect(row?.value).toBe("old");
    }
    await s.ok("/organization/create-role", body, s.owner.cookie);
  });

  it("says a short name is taken when two people want it at once", async () => {
    const s = await scene();
    const people = [s.owner, await s.signup("Pia"), await s.signup("Quinn")];
    const answers = await Promise.all(
      people.map((person) =>
        s.call(
          "/organization/create",
          { name: "Race", slug: "race" },
          person.cookie,
        ),
      ),
    );
    const statuses = answers.map(({ status }) => status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.filter((status) => status >= 500)).toEqual([]);
  });
});

describe("a custom sign-in provider that doesn't answer", () => {
  it("says so instead of failing without a word", async () => {
    const { app } = createApp();
    const admin = await signUpWithSession(app, "admin@example.com");
    const saved = await adminRequest(app, "PATCH", "/settings", admin.cookie, {
      values: {
        "oauth.custom.clientId": "client",
        "oauth.custom.clientSecret": "secret",
        "oauth.custom.discoveryUrl": "http://127.0.0.1:9/nothing-here",
      },
    });
    expect(saved.status).toBe(200);
    const response = await authPost(app, "/sign-in/oauth2", {
      providerId: "custom",
      callbackURL: "/",
    });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      code: "SIGN_IN_PROVIDER_UNAVAILABLE",
      message: expect.stringContaining("can't be reached"),
    });
  });
});
