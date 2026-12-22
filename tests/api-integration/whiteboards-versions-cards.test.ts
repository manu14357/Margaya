import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAiGatewayState } from "../../apps/api/src/ai/gateway";
import { setFakeResponder } from "../../apps/api/src/ai/provider/fake";
import type { ChatRequest } from "../../apps/api/src/ai/types";
import { saveWorkspaceAiSettings } from "../../apps/api/src/ai/workspace-settings";
import { linkPreviews } from "../../apps/api/src/page/link-preview";
import { PageTitleError } from "../../apps/api/src/utils/fetch-page-title";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import type { PageJson } from "./helpers/pages";
import {
  type ContentJson,
  createElement,
  json,
  setWhiteboardsEnabled,
  sticky,
  type WhiteboardScene,
  whiteboardScene,
} from "./helpers/whiteboards";

// A board's saved versions, and what is read for it from elsewhere: page
// cards, link cards (on pages too) and a proposed mind map.

type User = WhiteboardScene["ben"];
type Version = {
  id: string;
  kind: string;
  name: string | null;
  elementCount: number;
  createdById: string | null;
  canDelete: boolean;
};

const AI_ENV = ["MARGAYA_AI_ENABLED", "MARGAYA_AI_PROVIDER"] as const;

let s: WhiteboardScene;
let stranger: User;

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  s = await whiteboardScene();
  stranger = (await createWorkspaceMember({ role: "owner" })).user;
});

afterEach(() => {
  vi.restoreAllMocks();
  linkPreviews.enabled = true;
  setFakeResponder(null);
  for (const name of AI_ENV) delete process.env[name];
});

const status = async (user: User, path: string, init?: RequestInit) =>
  (await s.call(user, path, init)).status;

const newPage = (user: User, body: Record<string, unknown>) =>
  s.ok<PageJson>(user, `/page/project/${s.project.id}`, json("POST", body));

describe("saved versions of a board", () => {
  it("are saved with a name, listed, read back and deleted", async () => {
    const board = await s.create(s.ben, {
      title: "Plan",
      elements: [sticky("first idea")],
    });
    const all = `/whiteboard/${board.id}/versions`;
    const save = (user: User, body?: unknown) =>
      s.ok<Version>(
        user,
        all,
        body ? json("POST", body) : { method: "POST" },
        201,
      );
    const saved = await save(s.ben, { name: " Before review " });
    expect(saved).toMatchObject({
      kind: "manual",
      name: "Before review",
      elementCount: 1,
      createdById: s.ben.id,
      canDelete: true,
    });
    const one = `/whiteboard/${board.id}/versions/${saved.id}`;

    // Later work on the board leaves the version as it was.
    await s.ok(
      s.ben,
      `/whiteboard/${board.id}/elements`,
      json("POST", { elements: [sticky("second idea")] }),
    );
    const read = await s.ok<Version & ContentJson>(s.viewer, one);
    expect(read.elements.map((element) => element.text)).toEqual([
      "first idea",
    ]);
    expect(read.canDelete).toBe(false);

    const unnamed = await save(s.cara);
    expect(unnamed).toMatchObject({ name: null, elementCount: 2 });
    const manual = async (user: User) =>
      (await s.ok<{ versions: Version[] }>(user, all)).versions.filter(
        (version) => version.kind === "manual",
      );
    const listed = await manual(s.ben);
    expect(listed.map((version) => [version.id, version.canDelete])).toEqual([
      [unnamed.id, false],
      [saved.id, true],
    ]);
    expect(listed[0]).not.toHaveProperty("elements");

    // Its author or someone who runs boards; nobody else, and only once.
    for (const user of [s.viewer, s.cara]) {
      expect(await status(user, one, { method: "DELETE" })).toBe(403);
    }
    expect(await s.ok(s.ben, one, { method: "DELETE" })).toEqual({
      id: saved.id,
      whiteboardId: board.id,
    });
    expect(await status(s.ben, one, { method: "DELETE" })).toBe(404);
    expect(await status(s.ben, one)).toBe(404);
    await s.ok(s.admin, `${all}/${unnamed.id}`, { method: "DELETE" });
    expect(await manual(s.ben)).toEqual([]);
  });

  it("stay with their board and the people who may open it", async () => {
    const board = await s.create(s.ben, { elements: [sticky("ours")] });
    const other = await s.create(s.ben, { title: "Other" });
    const all = `/whiteboard/${board.id}/versions`;
    const { id } = await s.ok<Version>(
      s.ben,
      all,
      json("POST", { name: "v1" }),
      201,
    );
    expect(await status(s.viewer, all, { method: "POST" })).toBe(403);
    expect(await status(s.ben, all, json("POST", { label: "x" }))).toBe(400);
    expect(await status(s.ben, `/whiteboard/${other.id}/versions/${id}`)).toBe(
      404,
    );
    for (const [path, init] of [
      [all],
      [all, { method: "POST" }],
      [`${all}/${id}`],
      [`${all}/${id}`, { method: "DELETE" }],
    ] as [string, RequestInit?][]) {
      expect(await status(stranger, path, init), path).toBe(404);
    }

    await s.ok(s.ben, `/whiteboard/${board.id}/lock`, { method: "POST" });
    expect(await status(s.ben, all, { method: "POST" })).toBe(409);
    await setWhiteboardsEnabled(s.project.id, false);
    expect(await status(s.ben, all)).toBe(403);
  });

  it("can't be deleted when the board kept them by itself", async () => {
    const board = await s.create(s.ben, { elements: [sticky("start")] });
    const all = `/whiteboard/${board.id}/versions`;
    const { id } = await s.ok<Version>(s.ben, all, { method: "POST" }, 201);
    await s.ok(
      s.ben,
      `/whiteboard/${board.id}/elements`,
      json("POST", { elements: [sticky("more")] }),
    );
    const restored = await s.ok<{ version: Version }>(
      s.ben,
      `${all}/${id}/restore`,
      { method: "POST" },
    );
    expect(restored.version.kind).toBe("restore");
    expect(
      await status(s.admin, `${all}/${restored.version.id}`, {
        method: "DELETE",
      }),
    ).toBe(409);
  });
});

describe("page cards on a board", () => {
  it("tell only of pages the person may open", async () => {
    const guide = await newPage(s.ben, {
      title: "Guide",
      content: "How we **ship**.",
    });
    const secret = await newPage(s.ben, { title: "Secret", access: "private" });
    const board = await s.create(s.ben, {
      elements: [createElement("page", { pageId: guide.id } as never)],
    });
    const ids = `${guide.id},${secret.id},nope`;
    const cards = async (user: User, query = "") =>
      (
        await s.ok<{ cards: Record<string, unknown>[] }>(
          user,
          `/whiteboard/${board.id}/page-cards?ids=${ids}${query}`,
        )
      ).cards;
    const seen = await cards(s.viewer);
    expect(seen).toEqual([
      {
        pageId: guide.id,
        projectId: s.project.id,
        title: "Guide",
        icon: null,
        excerpt: "How we ship.",
      },
    ]);
    expect((await cards(s.ben)).map((card) => card.title).sort()).toEqual([
      "Guide",
      "Secret",
    ]);
    // A page note carries the text itself.
    const [note] = await cards(s.viewer, `&notes=${guide.id},${secret.id}`);
    expect(note?.truncated).toBe(false);
    expect(JSON.stringify(note?.blocks)).toContain('"ship"');

    expect(
      await status(stranger, `/whiteboard/${board.id}/page-cards?ids=${ids}`),
    ).toBe(404);
    expect(await status(s.ben, `/whiteboard/${board.id}/page-cards`)).toBe(400);
  });
});

describe("link previews", () => {
  const url = "https://example.com/post";
  const metadata = {
    url: "https://example.com/after-a-redirect",
    title: "A post",
    description: "About shipping",
    siteName: "Example",
    iconUrl: "https://example.com/favicon.ico",
    imageUrl: null,
  };

  it("are read for whoever may edit the page or the board", async () => {
    const page = await newPage(s.ben, { title: "Links" });
    const board = await s.create(s.ben);
    const read = vi.spyOn(linkPreviews, "fetch").mockResolvedValue(metadata);
    for (const path of [
      `/page/${page.id}/link-preview`,
      `/whiteboard/${board.id}/link-preview`,
    ]) {
      read.mockClear();
      const ask = (user: User, asked: unknown = url) =>
        s.call(user, path, json("POST", { url: asked }));
      expect((await ask(s.viewer)).status, path).toBe(403);
      expect((await ask(stranger)).status, path).toBe(404);
      for (const bad of ["ftp://example.com/x", "nonsense", null]) {
        expect((await ask(s.ben, bad)).status, path).toBe(400);
      }
      expect(read).not.toHaveBeenCalled();

      const answer = await ask(s.ben);
      expect(answer.status, path).toBe(200);
      // The card keeps the address the person gave.
      expect(await answer.json()).toEqual({ ...metadata, url });
      expect(read).toHaveBeenCalledExactlyOnceWith(url);

      // Why it failed is not told: it could describe the server's network.
      read.mockRejectedValueOnce(new PageTitleError("destination"));
      const failed = await ask(s.ben);
      expect(failed.status, path).toBe(422);
      expect(await failed.text()).not.toContain("destination");

      linkPreviews.enabled = false;
      expect((await ask(s.ben)).status, path).toBe(503);
      linkPreviews.enabled = true;

      await s.ok(s.ben, path.replace("link-preview", "lock"), {
        method: "POST",
      });
      expect((await ask(s.ben)).status, path).toBe(409);
      expect(read).toHaveBeenCalledTimes(2);
    }
  });

  it("don't reach into the server's own network", async () => {
    const board = await s.create(s.ben);
    for (const url of ["http://127.0.0.1/", "http://169.254.169.254/latest"]) {
      expect(
        await status(
          s.ben,
          `/whiteboard/${board.id}/link-preview`,
          json("POST", { url }),
        ),
        url,
      ).toBe(422);
    }
  });
});

describe("a proposed mind map", () => {
  it("is an outline for the topic, and writes nothing", async () => {
    process.env.MARGAYA_AI_ENABLED = "true";
    process.env.MARGAYA_AI_PROVIDER = "fake";
    resetAiGatewayState();
    const requests: ChatRequest[] = [];
    let topics: unknown[] = [
      { text: "Launch", depth: 0 },
      { text: "- Marketing", depth: 1 },
      { text: "Press", depth: 5 },
      { text: "Marketing", depth: 1 },
      { text: "Support", depth: 0 },
    ];
    setFakeResponder((request) => {
      requests.push(request);
      return { text: JSON.stringify({ topics }) };
    });
    const board = await s.create(s.ben, { elements: [sticky("Known risk")] });
    const ask = (user: User, body: unknown = { prompt: "Launch plan" }) =>
      s.call(user, `/ai/whiteboard/${board.id}/mindmap`, json("POST", body));

    // Off until the workspace turns AI on.
    expect((await ask(s.ben)).status).toBe(403);
    await saveWorkspaceAiSettings(s.workspaceId, { enabled: true }, s.owner.id);
    expect((await ask(s.viewer)).status).toBe(403);
    expect((await ask(stranger)).status).toBe(404);
    for (const body of [{ prompt: "x" }, { prompt: "Launch", branches: 40 }]) {
      expect((await ask(s.ben, body)).status).toBe(400);
    }
    expect(requests).toHaveLength(0);

    const answer = await ask(s.ben, { prompt: "Launch plan", branches: 3 });
    expect(answer.status, await answer.clone().text()).toBe(200);
    // One root, no repeats, and no level skipped.
    expect(await answer.json()).toEqual({
      topics: [
        { text: "Launch", depth: 0 },
        { text: "Marketing", depth: 1 },
        { text: "Press", depth: 2 },
        { text: "Support", depth: 1 },
      ],
    });
    const sent = JSON.stringify(requests[0]?.messages);
    expect(sent).toContain("Launch plan");
    expect(sent).toContain("Known risk");
    expect((await s.content(s.ben, board.id)).elements).toHaveLength(1);

    topics = [];
    expect((await ask(s.ben)).status).toBe(502);
    await s.ok(s.ben, `/whiteboard/${board.id}/lock`, { method: "POST" });
    expect((await ask(s.ben)).status).toBe(409);
  });
});
