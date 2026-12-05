import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../apps/api/src/index";
import { authPost, resetInstanceState } from "./helpers/instance-admin";

// Plain HTTP (setup.ts's localhost URLs): a __Host- cookie can't be set
// there, so the setting is ignored and the cookie keeps its usual name.
vi.hoisted(() => {
  process.env.AUTH_COOKIE_HOST_PREFIX = "true";
});

const PASSWORD = "correct horse battery staple";

describe("session cookie on plain HTTP", () => {
  beforeEach(resetInstanceState);

  it("keeps better-auth.session_token, SameSite=Lax and no Secure", async () => {
    const { app } = createApp();
    const email = "http-cookie@example.com";
    const signUp = await authPost(app, "/sign-up/email", {
      name: "Http Cookie",
      email,
      password: PASSWORD,
    });
    expect(signUp.status).toBe(200);
    const response = await authPost(app, "/sign-in/email", {
      email,
      password: PASSWORD,
    });
    expect(response.status).toBe(200);

    const line =
      response.headers
        .getSetCookie()
        .find((cookie) => cookie.startsWith("better-auth.session_token=")) ??
      "";
    expect(line).not.toBe("");
    expect(line).toMatch(/;\s*Path=\/(;|$)/);
    expect(line).toMatch(/;\s*HttpOnly/);
    expect(line).toMatch(/;\s*SameSite=Lax/);
    expect(line).not.toMatch(/;\s*Secure/);
    expect(line).not.toMatch(/;\s*Domain=/i);

    const pair = line.split(";")[0] ?? "";
    const pending = await app.request("/api/invitation/pending", {
      headers: { cookie: pair },
    });
    expect(pending.status).toBe(200);
  });
});
