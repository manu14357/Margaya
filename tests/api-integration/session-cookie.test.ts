import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../apps/api/src/index";
import { resetInstanceState } from "./helpers/instance-admin";

// A same-origin HTTPS install that opted in to __Host- session cookies. Read
// once, when the auth module loads.
vi.hoisted(() => {
  process.env.MARGAYA_API_URL = "https://margaya.example.com/api";
  process.env.MARGAYA_CLIENT_URL = "https://margaya.example.com";
  process.env.AUTH_COOKIE_HOST_PREFIX = "true";
});

const ORIGIN = "https://margaya.example.com";
const PASSWORD = "correct horse battery staple";

type App = ReturnType<typeof createApp>["app"];

function post(app: App, path: string, body: unknown) {
  return app.request(`/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: ORIGIN },
    body: JSON.stringify(body),
  });
}

/** Set-Cookie lines that set a value (not the expiring ones). */
function issued(response: Response) {
  return response.headers
    .getSetCookie()
    .filter((line) => !/^[^=]+=;/.test(line));
}

async function signIn(app: App) {
  const email = "host-cookie@example.com";
  const signUp = await post(app, "/sign-up/email", {
    name: "Host Cookie",
    email,
    password: PASSWORD,
  });
  expect(signUp.status, await signUp.clone().text()).toBe(200);
  const response = await post(app, "/sign-in/email", {
    email,
    password: PASSWORD,
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return response;
}

describe("session cookie with AUTH_COOKIE_HOST_PREFIX on HTTPS", () => {
  beforeEach(resetInstanceState);

  it("signs in with a __Host- cookie: Secure, host-only, Path=/, SameSite=Lax", async () => {
    const { app } = createApp();
    const lines = issued(await signIn(app));
    const session = lines.filter((line) => line.includes("session_token="));
    expect(session).toHaveLength(1);
    const [line = ""] = session;
    expect(line.startsWith("__Host-better-auth.session_token=")).toBe(true);
    expect(line).toMatch(/;\s*Path=\/(;|$)/);
    expect(line).toMatch(/;\s*Secure/);
    expect(line).toMatch(/;\s*HttpOnly/);
    expect(line).toMatch(/;\s*SameSite=Lax/);
    expect(line).not.toMatch(/;\s*Domain=/i);
    // Every cookie sign-in sets names its SameSite.
    for (const cookie of lines) expect(cookie).toMatch(/;\s*SameSite=/);
  });

  it("authenticates with the new name, and not with the old one", async () => {
    const { app } = createApp();
    const line = issued(await signIn(app)).find((cookie) =>
      cookie.startsWith("__Host-better-auth.session_token="),
    );
    const pair = (line ?? "").split(";")[0] ?? "";
    const value = pair.slice(pair.indexOf("=") + 1);

    const withCookie = (cookie: string) => ({ headers: { cookie } });
    expect(
      (await app.request("/api/invitation/pending", withCookie(pair))).status,
    ).toBe(200);
    const session = await app.request(
      "/api/auth/get-session",
      withCookie(pair),
    );
    expect(await session.json()).toMatchObject({
      user: { email: "host-cookie@example.com" },
    });

    // Turning the setting on renames the cookie: sessions from before it
    // sign in again once.
    const oldName = `__Secure-better-auth.session_token=${value}`;
    expect(
      (await app.request("/api/invitation/pending", withCookie(oldName)))
        .status,
    ).toBe(401);
  });
});
