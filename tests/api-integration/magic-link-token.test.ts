import * as email from "@margaya/email";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import {
  authPost,
  issuedCookies,
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";

// Sign-in links are stored hashed, so another flow's verification row (an
// OAuth sign-in's state is stored under its plain value) can never be spent as
// a link to sign in as someone else.

type App = ReturnType<typeof createApp>["app"];

let app: App;

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  app = createApp().app;
  await signUpWithSession(app, "admin@acme.test");
  await signUpWithSession(app, "victim@acme.test");
});

afterEach(() => vi.restoreAllMocks());

function verify(token: string) {
  const query = new URLSearchParams({ token, callbackURL: `${ORIGIN}/` });
  return app.request(`/api/auth/magic-link/verify?${query}`, {
    headers: { Origin: ORIGIN },
  });
}

describe("sign-in links", () => {
  it("still sign the person in, and keep only a hash of the token", async () => {
    const send = vi
      .spyOn(email, "sendMagicLinkEmail")
      .mockResolvedValue(undefined);
    const sent = await authPost(app, "/sign-in/magic-link", {
      email: "victim@acme.test",
    });
    expect(sent.status).toBe(200);
    const url = new URL(String(send.mock.calls[0]?.[2]?.magicLink));
    const token = url.searchParams.get("token") ?? "";
    expect(token).not.toBe("");

    const stored = await db
      .select({ identifier: schema.verificationTable.identifier })
      .from(schema.verificationTable);
    expect(stored.map((row) => row.identifier)).not.toContainEqual(
      expect.stringContaining(token),
    );

    const response = await verify(token);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).not.toContain("error");
    expect(issuedCookies(response)).toContain("session_token");
  });

  it("can't be forged from a verification row stored under its plain value", async () => {
    const state = "attacker-chosen-oauth-state-value";
    await db.insert(schema.verificationTable).values({
      identifier: state,
      value: JSON.stringify({ email: "victim@acme.test", name: "" }),
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });

    const response = await verify(state);
    expect(issuedCookies(response)).not.toContain("session_token");
    expect(response.headers.get("location")).toContain("error");

    const sessions = await db
      .select({ id: schema.sessionTable.id })
      .from(schema.sessionTable)
      .innerJoin(
        schema.userTable,
        eq(schema.userTable.id, schema.sessionTable.userId),
      )
      .where(eq(schema.userTable.email, "victim@acme.test"));
    // Only the session from signing up.
    expect(sessions).toHaveLength(1);
  });
});
