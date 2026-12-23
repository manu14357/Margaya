import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { AREAS } from "./areas/index.mjs";
import { PEOPLE, WORKSPACE } from "./company.mjs";
import { COVERED } from "./coverage.mjs";
import { Session } from "./lib/client.mjs";
import { SeedContext } from "./lib/context.mjs";
import { at, day, mondayOffset, workOffset } from "./lib/dates.mjs";
import { findWorkspace, retireWorkspace } from "./lib/people.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COMPONENTS = path.resolve(HERE, "../../apps/web/src/components");

/** Every `export const X_TABS = [...]` of the web app, by module. */
function tabsOfTheApp() {
  const found = new Map();
  for (const entry of readdirSync(COMPONENTS, { recursive: true })) {
    if (!/\.tsx?$/.test(entry)) continue;
    const source = readFileSync(path.join(COMPONENTS, entry), "utf8");
    for (const [, name, body] of source.matchAll(
      /export const ([A-Z]+)_TABS = \[([^\]]*)\] as const/g,
    )) {
      found.set(
        name.toLowerCase(),
        [...body.matchAll(/"([^"]+)"/g)].map(([, tab]) => tab),
      );
    }
  }
  return found;
}

test("the coverage check knows every tab of every module", () => {
  const tabs = tabsOfTheApp();
  assert.deepEqual(
    Object.keys(COVERED).filter((module) => !tabs.has(module)),
    [],
    "a covered module has no tabs in the web app",
  );
  for (const [module, covered] of Object.entries(COVERED)) {
    // Settings tabs hold switches, not records.
    const missing = tabs
      .get(module)
      .filter((tab) => tab !== "settings" && !covered.includes(tab));
    assert.deepEqual(missing, [], `${module} has tabs without a check`);
  }
});

test("areas and people are well formed", () => {
  assert.equal(new Set(AREAS.map((area) => area.key)).size, AREAS.length);
  for (const area of AREAS) {
    assert.equal(typeof area.run, "function", area.key);
    assert.ok(area.title, area.key);
  }
  for (const person of Object.values(PEOPLE)) {
    assert.match(person.email, /\.example$/);
  }
});

test("every project icon is one the app draws", () => {
  const source = readFileSync(
    path.join(COMPONENTS, "../constants/project-icons.ts"),
    "utf8",
  );
  const known = source.slice(source.indexOf("const icons = {"));
  for (const file of readdirSync(path.join(HERE, "areas"))) {
    const area = readFileSync(path.join(HERE, "areas", file), "utf8");
    for (const [, icon] of area.matchAll(/ icon: "([A-Z][A-Za-z0-9]+)"/g)) {
      assert.match(known, new RegExp(`\\b${icon}\\b`), `${file}: ${icon}`);
    }
  }
});

test("dates count from today and work days skip weekends", () => {
  assert.equal(Number(day(0).slice(8)), new Date(at(0, 12)).getDate());
  assert.equal(new Date(at(mondayOffset(0), 12)).getDay(), 1);
  for (let offset = -10; offset <= 10; offset += 1) {
    const weekday = new Date(at(workOffset(offset), 12)).getDay();
    if (offset !== 0) assert.ok(weekday >= 1 && weekday <= 5, String(offset));
  }
});

test("a server that is not on this computer is refused", () => {
  const run = spawnSync(
    process.execPath,
    [path.join(HERE, "demo.mjs"), "--api", "https://margaya.example"],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 1);
  assert.match(run.stderr, /not on this computer/);
});

test("an unknown area is refused before anything is sent", () => {
  const run = spawnSync(
    process.execPath,
    [path.join(HERE, "demo.mjs"), "--only", "nothing"],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 1);
  assert.match(run.stderr, /no area "nothing"/);
});

/** An owner whose server has these workspaces; every write is written down. */
function ownerOf(workspaces, writes = []) {
  return {
    id: "elena-id",
    get: async (url) => {
      if (url === "/auth/organization/list") return workspaces;
      if (url.endsWith("/list-members")) {
        return { members: [{ id: "m1", userId: "elena-id", role: "owner" }] };
      }
      return { pending: false };
    },
    raw: async (...call) => writes.push(call),
    call: async (...call) => {
      writes.push(call);
      return { dueAt: null };
    },
  };
}

test("only a workspace the command made is found or retired", async () => {
  const theirs = { id: "w1", name: WORKSPACE.name, metadata: null };
  const ours = {
    id: "w2",
    name: WORKSPACE.name,
    metadata: JSON.stringify({ madeBy: "margaya-demo-seed" }),
  };
  assert.equal(await findWorkspace(ownerOf([theirs]), null), null);
  assert.equal((await findWorkspace(ownerOf([theirs, ours]), null)).id, "w2");
  assert.equal((await findWorkspace(ownerOf([theirs]), "w1")).id, "w1");

  const writes = [];
  await assert.rejects(
    retireWorkspace(ownerOf([theirs], writes), theirs, null),
    /Refused/,
  );
  await assert.rejects(
    retireWorkspace(
      ownerOf([ours], writes),
      { ...ours, name: "Real work" },
      null,
    ),
    /Refused/,
  );
  assert.deepEqual(writes, []);
  await retireWorkspace(ownerOf([ours], writes), ours, null);
  assert.equal(writes.at(-1)[1], "/workspace/w2/deletion");
});

test("a story that stopped half way sends only the rest", async () => {
  const state = { data: { done: {}, calls: {} }, save() {} };
  const ctx = new SeedContext({ target: {}, state, log() {} });
  const sent = [];
  let broken = true;
  ctx.people.elena = {
    call: async (_method, url, body) => {
      if (broken && body.name === "second") throw new Error("not now");
      sent.push(body.name);
      return { id: `${url}/${body.name}` };
    },
  };
  const story = async (s) => {
    const first = await s.post("elena", "/things", {
      name: "first",
      on: day(broken ? 0 : 1),
    });
    await s.try("the second", () =>
      s.post("elena", "/things", { name: "second" }),
    );
    const third = await s.post("elena", "/things", { name: "third" });
    return { first: first.id, third: third.id };
  };
  const before = await ctx.scene("story", story);
  assert.equal(ctx.failures.length, 1);
  broken = false;
  assert.deepEqual(await ctx.scene("story", story), before);
  assert.deepEqual(sent, ["first", "third", "second"]);
  await ctx.scene("story", story);
  assert.equal(sent.length, 3);
});

test("a server that asks for patience is asked again", async () => {
  let asked = 0;
  const server = createServer((_request, response) => {
    asked += 1;
    if (asked < 3) response.writeHead(429, { "X-Retry-After": "1" });
    response.end(JSON.stringify({ id: "new" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const apiURL = `http://127.0.0.1:${server.address().port}`;
    const session = new Session(
      { apiURL, clientURL: apiURL },
      { name: "Test" },
    );
    assert.deepEqual(await session.call("POST", "/auth/sign-up/email", {}), {
      id: "new",
    });
    assert.equal(asked, 3);
  } finally {
    server.close();
  }
});
