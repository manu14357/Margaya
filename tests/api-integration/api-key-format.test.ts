import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  API_KEY_PATTERN,
  apiKeyChecksum,
  generateApiKey,
} from "../../apps/api/src/api-key/format";
import { auth } from "../../apps/api/src/auth";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { resetApiKeyRateLimits } from "../../apps/api/src/utils/api-key-rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { ORIGIN, signUpWithSession } from "./helpers/instance-admin";

type App = ReturnType<typeof createApp>["app"];
type Created = { id: string; key: string; start: string | null };

const hashOf = (key: string) =>
  createHash("sha256").update(key).digest("base64url");

// A route any signed-in person or key may read, with no workspace needed.
const PATH = "/api/notification";

async function createKey(app: App, cookie: string) {
  const response = await app.request("/api/api-key", {
    method: "POST",
    headers: { cookie, Origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ name: "CI", expiresIn: null, access: "full" }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Created;
}

/** The same random part with a checksum that is one character off. */
function withWrongChecksum(key: string) {
  const last = key.at(-1) === "0" ? "1" : "0";
  return `${key.slice(0, -1)}${last}`;
}

describe("API integration: API key format", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    resetApiKeyRateLimits();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("makes keys of mgy_, 64 random characters and a checksum", async () => {
    const { app } = createApp();
    const { cookie } = await signUpWithSession(app, "owner@example.com");

    const created = await createKey(app, cookie);
    expect(created.key).toMatch(API_KEY_PATTERN);
    expect(created.key.slice(-6)).toBe(
      apiKeyChecksum(created.key.slice(4, 68)),
    );
    // The list shows the prefix and six characters, never the key.
    expect(created.start).toBe(created.key.slice(0, 10));

    const [row] = await db
      .select()
      .from(schema.apikeyTable)
      .where(eq(schema.apikeyTable.id, created.id));
    expect(row?.key).toBe(hashOf(created.key));
    expect(row?.prefix).toBe("mgy_");
    expect(row?.start).toBe(created.key.slice(0, 10));

    for (const headers of [
      { Authorization: `Bearer ${created.key}` },
      { "x-api-key": created.key },
    ]) {
      expect((await app.request(PATH, { headers })).status).toBe(200);
    }
    // Better Auth's own routes accept it too.
    const whoami = await app.request("/api/auth/get-session", {
      headers: { "x-api-key": created.key, Origin: ORIGIN },
    });
    expect(whoami.status).toBe(200);
    expect(await whoami.json()).toMatchObject({
      user: { id: expect.any(String) },
    });

    const list = await app.request("/api/api-key", { headers: { cookie } });
    expect(await list.json()).toEqual([
      expect.objectContaining({ id: created.id, start: created.start }),
    ]);
  });

  it("refuses a key with a wrong checksum before anything looks it up", async () => {
    const { app } = createApp();
    const { cookie } = await signUpWithSession(app, "owner@example.com");
    const created = await createKey(app, cookie);
    const wrong = withWrongChecksum(created.key);

    const getSession = vi.spyOn(auth.api, "getSession");
    const paths = [PATH, "/api/auth/get-session", "/api/mcp", "/api/config"];
    for (const path of paths) {
      for (const headers of [
        { Authorization: `Bearer ${wrong}` },
        { "x-api-key": wrong },
        { "x-api-key": created.key.slice(0, -3) },
        { Authorization: "Bearer mgy_" },
      ]) {
        const response = await app.request(path, {
          headers: { ...headers, Origin: ORIGIN },
        });
        expect(response.status, `${path} ${JSON.stringify(headers)}`).toBe(401);
        expect(await response.text()).toBe("Unauthorized");
      }
    }
    // No session lookup either; tests/api/api-key and
    // tests/api/utils/verify-api-key-format.test.ts cover the key lookup.
    expect(getSession).not.toHaveBeenCalled();

    // A well-formed key that was never issued is looked up, and not found.
    const unknown = await app.request(PATH, {
      headers: { Authorization: `Bearer ${generateApiKey()}` },
    });
    expect(unknown.status).toBe(401);
  });

  it("keeps keys made before the format working", async () => {
    const { app } = createApp();
    const { user } = await signUpWithSession(app, "owner@example.com");
    // What the plugin made before: 64 letters, no prefix, first 6 shown.
    const legacy =
      "aBcDeFgHiJkLmNoPqRsTuVwXyZaBcDeFgHiJkLmNoPqRsTuVwXyZaBcDeFgHiJkL";
    expect(legacy).toHaveLength(64);
    await db.insert(schema.apikeyTable).values({
      referenceId: user.id,
      userId: user.id,
      key: hashOf(legacy),
      start: legacy.slice(0, 6),
      name: "old key",
      createdAt: new Date(),
      updatedAt: new Date(),
      enabled: true,
    });

    for (const headers of [
      { Authorization: `Bearer ${legacy}` },
      { "x-api-key": legacy },
    ]) {
      expect((await app.request(PATH, { headers })).status).toBe(200);
    }
    const whoami = await app.request("/api/auth/get-session", {
      headers: { "x-api-key": legacy, Origin: ORIGIN },
    });
    expect(whoami.status).toBe(200);
    expect(await whoami.json()).toMatchObject({ user: { id: user.id } });
  });

  it("gives every key the same prefix, whatever the caller asks for", async () => {
    const { app } = createApp();
    const { cookie, user } = await signUpWithSession(app, "owner@example.com");
    const create = (body: unknown) =>
      app.request("/api/auth/api-key/create", {
        method: "POST",
        headers: { cookie, Origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    for (const prefix of ["mgslack_", "mgagent_", "mine_", "x"]) {
      expect((await create({ name: "Mine", prefix })).status).toBe(400);
    }
    expect(await db.select().from(schema.apikeyTable)).toHaveLength(0);

    const plain = await create({ name: "Mine" });
    expect(plain.status).toBe(200);
    const made = (await plain.json()) as Created;
    expect(made.key).toMatch(API_KEY_PATTERN);

    // Every key a person makes is in their list, whatever prefix is stored
    // with it. Only the one-action keys the Slack app makes are left out.
    const stored = (name: string, start: string) => ({
      referenceId: user.id,
      userId: user.id,
      key: hashOf(`${name}-${start}`),
      name,
      start,
      prefix: "mgslack_",
      createdAt: new Date(Date.now() - 60_000),
      updatedAt: new Date(),
      enabled: true,
    });
    await db
      .insert(schema.apikeyTable)
      .values([stored("Older", "mgslac"), stored("Slack", "mgslack_AbCd")]);
    const list = await app.request("/api/api-key", { headers: { cookie } });
    expect(await list.json()).toEqual([
      expect.objectContaining({ id: made.id, start: made.key.slice(0, 10) }),
      expect.objectContaining({ name: "Older", start: "mgslac" }),
    ]);
  });
});
