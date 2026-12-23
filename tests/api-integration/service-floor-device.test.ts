import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import { workspaceUserTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { resetPinBudgetMemory } from "../../apps/api/src/shared-device/pin-budget";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { createProjectFixture } from "./helpers/fixtures";
import {
  authPost,
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";
import type { Json } from "./helpers/purchasing";
import { jobScene } from "./helpers/service-jobs";

// What a person unlocked on a shared device reaches of service: the calls of
// the floor screens and nothing else (apps/api/src/shared-device/scope.ts).
// An owner holds the device, so every refusal is the device's.

const PASSWORD = "correct horse battery staple";
const PIN = "482915";

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  resetPinBudgetMemory();
});

function keep(cookie: string, response: Response) {
  const jar = new Map(
    cookie
      .split("; ")
      .filter(Boolean)
      .map((pair) => {
        const at = pair.indexOf("=");
        return [pair.slice(0, at), pair.slice(at + 1)] as const;
      }),
  );
  for (const line of response.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    const at = pair.indexOf("=");
    const value = pair.slice(at + 1);
    if (!value || /max-age=0/i.test(line)) jar.delete(pair.slice(0, at));
    else jar.set(pair.slice(0, at), value);
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function deviceScene(limited = false) {
  const s = await jobScene({ stock: true });
  const { workspaceId } = s;
  const here = await s.job();
  const { project } = await createProjectFixture({
    workspaceId,
    name: "Other",
    slug: "OTH",
  });
  const there = await s.job({ projectId: project.id, title: "Elsewhere" });
  await s.item("SEAL");
  vi.restoreAllMocks();
  const { app } = createApp();
  const email = "van.lead@example.com";
  const signUp = await signUpWithSession(app, email);
  await db.insert(workspaceUserTable).values({
    workspaceId,
    userId: signUp.user.id,
    role: "owner",
    joinedAt: new Date(),
  });
  const request = async (
    cookie: string,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    const res = await app.request(path, {
      method,
      headers: {
        cookie,
        Origin: ORIGIN,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text };
  };
  const base = `/api/shared-device/workspace/${workspaceId}`;
  const owner = signUp.cookie;
  await request(owner, "PUT", `${base}/settings`, {
    enabled: true,
    pinRequired: false,
    idleMinutes: 2,
  });
  await request(owner, "PUT", "/api/shared-device/pin", { pin: PIN });
  const made = await request(owner, "POST", `${base}/devices`, {
    name: "Van tablet",
    ...(limited ? { projectIds: [s.projectId] } : {}),
  });
  expect(made.status, made.text).toBeLessThan(300);
  let cookie = keep(
    "",
    await authPost(app, "/sign-in/email", { email, password: PASSWORD }),
  );
  const redeemed = await authPost(
    app,
    "/shared-device/redeem",
    { code: made.json.setupCode },
    { cookie },
  );
  expect(redeemed.status).toBe(200);
  cookie = keep(cookie, redeemed);
  const unlocked = await authPost(
    app,
    "/shared-device/unlock",
    { userId: signUp.user.id, pin: PIN },
    { cookie },
  );
  expect(unlocked.status).toBe(200);
  cookie = keep(cookie, unlocked);
  return {
    ...s,
    here,
    there,
    api: `/api/service/${workspaceId}`,
    tap: (method: string, path: string, body?: unknown) =>
      request(cookie, method, path, body),
    desk: (method: string, path: string, body?: unknown) =>
      request(owner, method, path, body),
  };
}

describe("service on a shared device", () => {
  it("does a job from finding it to finishing it, without prices", async () => {
    const s = await deviceScene();
    const { tap, api, here } = s;
    const found = await tap("GET", `${api}/floor/find?q=${here.number}`);
    expect(found.json).toMatchObject({
      canCreate: true,
      jobs: [{ id: here.id }],
    });
    const parts = await tap("GET", `${api}/floor/parts?q=seal`);
    expect(parts.json.items).toHaveLength(1);
    const one = `${api}/jobs/${here.id}`;
    expect((await tap("GET", one)).json).toMatchObject({
      pricesShown: false,
      billRate: null,
    });
    const steps: [string, string, Json][] = [
      ["POST", "/start", {}],
      ["POST", "/timer/start", {}],
      ["POST", "/timer/stop", {}],
      ["PUT", "/work", { findings: "Worn" }],
      ["POST", "/parts", { description: "Glue", quantity: "1" }],
      ["POST", "/hold", { reason: "Lunch" }],
      ["POST", "/resume", {}],
      ["POST", "/complete", { resolution: "Sealed" }],
    ];
    for (const [method, path, body] of steps) {
      const res = await tap(method, one + path, body);
      expect(res.status, `${path}: ${res.text}`).toBe(200);
    }
    const made = await tap("POST", `${api}/jobs`, {
      title: "Noise",
      customerId: s.acme,
    });
    expect(made.status, made.text).toBe(200);
  });

  it("refuses everything else, whatever the person's own role", async () => {
    const s = await deviceScene();
    const one = `${s.api}/jobs/${s.here.id}`;
    const refused: [string, string, Json?][] = [
      ["PATCH", one, { title: "x" }],
      ["DELETE", one],
      ["POST", `${one}/cancel`, {}],
      ["POST", `${one}/reopen`, {}],
      ["GET", `${one}/costs`],
      ["PUT", `${one}/estimate`, { lines: [] }],
      ["GET", `${one}/estimate/pdf`],
      ["GET", `${one}/estimate/email`],
      ["POST", `${one}/estimate/send`, {}],
      ["POST", `${one}/estimate/answer`, { answer: "approved", name: "x" }],
      ["POST", `${one}/estimate/revise`, {}],
      ["PATCH", `${one}/parts/x`, {}],
      ["POST", `${one}/invoice`, {}],
      ["GET", `${s.api}/dispatch`],
      ["POST", `${s.api}/dispatch/visits`, {}],
      ["DELETE", `${s.api}/dispatch/visits/x`],
      ["GET", `${s.api}/settings`],
      ["PATCH", `${s.api}/settings`, {}],
      ["GET", `${s.api}/units`],
      ["GET", `${s.api}/returns`],
      ["GET", `/api/sales/${s.workspaceId}/customers`],
      [
        "GET",
        `/api/workspace/${s.workspaceId}/records/service_job/${s.here.id}/history`,
      ],
      ["GET", `/api/workspace/${s.workspaceId}/records/service_job/export`],
    ];
    for (const [method, path, body] of refused) {
      const res = await s.tap(method, path, body);
      expect(res.status, `${method} ${path}: ${res.text}`).toBe(403);
    }
    // The same person at a desk is not held back.
    expect((await s.desk("GET", `${s.api}/settings`)).status).toBe(200);
    expect(
      (await s.tap("GET", "/api/service/another-workspace/jobs")).status,
    ).toBe(403);
  });

  it("keeps a device of one project to that project's jobs", async () => {
    const s = await deviceScene(true);
    const list = await s.tap("GET", `${s.api}/jobs`);
    expect(list.status, list.text).toBe(200);
    expect(list.json.jobs.map((job: Json) => job.id)).toEqual([s.here.id]);
    const found = await s.tap("GET", `${s.api}/floor/find?q=acme`);
    expect(found.json).toMatchObject({
      canCreate: false,
      units: [],
      customers: [],
    });
    expect(found.json.jobs).toHaveLength(1);
    expect((await s.tap("GET", `${s.api}/floor/parts?q=seal`)).status).toBe(
      200,
    );
    const other = `${s.api}/jobs/${s.there.id}`;
    expect((await s.tap("GET", other)).status).toBe(404);
    expect((await s.tap("POST", `${other}/start`, {})).status).toBe(404);
    expect(
      (await s.tap("POST", `${s.api}/jobs/${s.here.id}/start`, {})).status,
    ).toBe(200);
    expect(
      (
        await s.tap("POST", `${s.api}/jobs`, {
          title: "x",
          customerId: s.acme,
        })
      ).status,
    ).toBe(403);
  });
});
