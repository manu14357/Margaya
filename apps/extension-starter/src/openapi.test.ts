import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "./client.ts";
import { fillPath, indexOperations } from "./openapi.ts";

const operations = indexOperations({
  paths: {
    "/task/{projectId}": { post: { operationId: "createTask" } },
    "/project": { get: { operationId: "listProjects" } },
  },
});

test("indexes operations by id", () => {
  assert.deepEqual(operations.get("createTask"), {
    method: "POST",
    path: "/task/{projectId}",
  });
});

test("encodes path values and refuses missing ones", () => {
  assert.equal(
    fillPath("/task/{projectId}", { projectId: "a/../b" }),
    "/task/a%2F..%2Fb",
  );
  assert.throws(() => fillPath("/task/{projectId}", {}), /projectId/);
});

test("calls an operation with the key, query and body", async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const client = createClient({
    baseUrl: "https://pm.example.test/",
    apiKey: "key-1",
    operations,
    fetch: (async (url: URL, init: RequestInit) => {
      seen.push({ url: String(url), init });
      return new Response(JSON.stringify({ id: "t1" }), { status: 200 });
    }) as typeof fetch,
  });
  await client.call("listProjects", { query: { workspaceId: "ws1" } });
  await client.call("createTask", {
    path: { projectId: "p1" },
    body: { title: "Hi" },
  });
  assert.equal(
    seen[0]?.url,
    "https://pm.example.test/api/project?workspaceId=ws1",
  );
  assert.equal(seen[1]?.init.method, "POST");
  assert.equal(seen[1]?.init.body, JSON.stringify({ title: "Hi" }));
  assert.equal(
    (seen[1]?.init.headers as Record<string, string> | undefined)?.[
      "x-api-key"
    ],
    "key-1",
  );
});

test("turns an error answer into an error", async () => {
  const client = createClient({
    baseUrl: "https://pm.example.test",
    apiKey: "key-1",
    operations,
    fetch: (async () =>
      new Response("Forbidden", { status: 403 })) as typeof fetch,
  });
  await assert.rejects(client.call("listProjects"), { status: 403 });
  await assert.rejects(client.call("nope"), /Unknown operation/);
});

test("the committed spec has every operation the walk-through calls", async () => {
  const { loadOperations } = await import("./openapi.ts");
  const { fileURLToPath } = await import("node:url");
  const committed = await loadOperations(
    fileURLToPath(new URL("../../docs/openapi.json", import.meta.url)),
  );
  for (const id of [
    "getSession",
    "listOrganization",
    "listProjects",
    "createTask",
  ]) {
    assert.ok(committed.has(id), `${id} is missing from openapi.json`);
  }
});
