import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../apps/api/src/events", () => ({
  publishEvent: vi.fn(async () => {}),
  subscribeToEvent: vi.fn(),
}));

const {
  createElement,
  DEFAULT_BOARD_SETTINGS,
  elementsMap,
  encodeBoardState,
  readElements,
  readSettings,
  writeElements,
} = await import("../../../apps/api/src/whiteboard/board");
const {
  readVersionContent,
  shouldTakeAutoVersion,
  snapshotHash,
  takeAutoVersion,
  takeAutoVersionSafely,
  versionsToTrim,
  WHITEBOARD_VERSION_LIMITS,
} = await import("../../../apps/api/src/whiteboard/versions");
const { applySnapshot, canDeleteVersion } = await import(
  "../../../apps/api/src/whiteboard/controllers/versions"
);

const now = new Date("2026-11-27T12:00:00.000Z");
const minutesAgo = (minutes: number) =>
  new Date(now.getTime() - minutes * 60_000);

const caller = {
  userId: "u1",
  canRead: true,
  canCreate: true,
  canUpdate: true,
  isManager: false,
};

describe("automatic version timing", () => {
  it("snapshots when there is no version or the newest is old enough", () => {
    expect(shouldTakeAutoVersion(null, now)).toBe(true);
    expect(shouldTakeAutoVersion(minutesAgo(10), now)).toBe(true);
    expect(shouldTakeAutoVersion(minutesAgo(60), now)).toBe(true);
  });

  it("waits for the interval after the newest version", () => {
    expect(shouldTakeAutoVersion(minutesAgo(0), now)).toBe(false);
    expect(shouldTakeAutoVersion(minutesAgo(9.9), now)).toBe(false);
  });
});

describe("version trimming", () => {
  it("keeps the newest automatic and manual versions separately", () => {
    const versions = [
      ...Array.from({ length: 22 }, (_, index) => ({
        id: `a${index}`,
        kind: index % 2 === 0 ? "auto" : "restore",
      })),
      ...Array.from({ length: 21 }, (_, index) => ({
        id: `m${index}`,
        kind: "manual",
      })),
    ];
    expect(versionsToTrim(versions)).toEqual(["a20", "a21", "m20"]);
    expect(WHITEBOARD_VERSION_LIMITS.automatic).toBe(20);
  });

  it("trims nothing under the limits", () => {
    expect(
      versionsToTrim([
        { id: "a", kind: "auto" },
        { id: "m", kind: "manual" },
      ]),
    ).toEqual([]);
  });
});

describe("snapshot hashes", () => {
  it("ignore version stamps, so a restored copy hashes like its source", () => {
    const sticky = createElement("sticky", { text: "hi", x: 1, y: 2 });
    const restamped = {
      ...sticky,
      version: sticky.version + 5,
      nonce: 42,
      updatedAt: 1,
      updatedBy: "someone",
    };
    const settings = { ...DEFAULT_BOARD_SETTINGS };
    expect(snapshotHash({ elements: [sticky], settings })).toBe(
      snapshotHash({ elements: [restamped], settings }),
    );
  });

  it("change with the content and the settings", () => {
    const sticky = createElement("sticky", { text: "hi" });
    const settings = { ...DEFAULT_BOARD_SETTINGS };
    const base = snapshotHash({ elements: [sticky], settings });
    expect(
      snapshotHash({ elements: [{ ...sticky, text: "bye" }], settings }),
    ).not.toBe(base);
    expect(
      snapshotHash({
        elements: [sticky],
        settings: { ...settings, background: "#000000" },
      }),
    ).not.toBe(base);
  });
});

describe("stored version content", () => {
  it("is validated again and leaves out deleted and broken elements", () => {
    const good = createElement("rectangle", { x: 5 });
    const gone = { ...createElement("ellipse"), deleted: true };
    const content = readVersionContent({
      elements: [good, gone, { id: 7, type: "nope" }],
      settings: { background: "#123456", bogus: true },
    });
    expect(content.elements.map((element) => element.id)).toEqual([good.id]);
    expect(content.settings.background).toBe("#123456");
    expect(content.settings).not.toHaveProperty("bogus");
  });

  it("reads anything else as an empty board", () => {
    expect(readVersionContent(null).elements).toEqual([]);
    expect(readVersionContent("x").settings).toEqual(
      expect.objectContaining({
        background: DEFAULT_BOARD_SETTINGS.background,
      }),
    );
  });
});

describe("deleting versions", () => {
  it("is for manual versions, by their author or a manager", () => {
    const manual = { kind: "manual", createdById: "u1" };
    expect(canDeleteVersion(manual, caller)).toBe(true);
    expect(canDeleteVersion(manual, { ...caller, userId: "u2" })).toBe(false);
    expect(
      canDeleteVersion(manual, { ...caller, userId: "u2", isManager: true }),
    ).toBe(true);
    expect(canDeleteVersion(manual, { ...caller, canUpdate: false })).toBe(
      false,
    );
    expect(
      canDeleteVersion(
        { kind: "auto", createdById: "u1" },
        {
          ...caller,
          isManager: true,
        },
      ),
    ).toBe(false);
  });
});

describe("applying a snapshot to a board", () => {
  it("restores, removes and re-adds elements, and leaves equal ones alone", () => {
    const kept = createElement("rectangle", { x: 1 });
    const changed = createElement("sticky", { text: "before" });
    const removedLater = createElement("ellipse", { x: 9 });
    const addedLater = createElement("text", { text: "new" });

    const doc = new Y.Doc();
    // The board now: `changed` edited, `removedLater` deleted, `addedLater` new.
    writeElements(doc, [
      kept,
      { ...changed, text: "after", version: changed.version + 1 },
      { ...removedLater, deleted: true, version: removedLater.version + 1 },
      addedLater,
    ]);
    doc.getMap("settings").set("background", "#000000");

    applySnapshot(
      doc,
      {
        elements: [kept, changed, removedLater],
        settings: { ...DEFAULT_BOARD_SETTINGS },
      },
      "restorer",
    );

    const live = readElements(doc);
    const byId = new Map(live.map((element) => [element.id, element]));
    expect([...byId.keys()].sort()).toEqual(
      [kept.id, changed.id, removedLater.id].sort(),
    );
    expect(byId.get(changed.id)).toMatchObject({ text: "before" });
    // Written above the tombstone and the edit, so every replica takes it.
    expect(byId.get(removedLater.id)?.version).toBeGreaterThan(
      removedLater.version + 1,
    );
    expect(byId.get(changed.id)?.updatedBy).toBe("restorer");
    // Untouched elements keep their version.
    expect(byId.get(kept.id)?.version).toBe(kept.version);
    expect(elementsMap(doc).get(addedLater.id)?.deleted).toBe(true);
    expect(readSettings(doc).background).toBe(
      DEFAULT_BOARD_SETTINGS.background,
    );
  });
});

/** A drizzle-shaped fake: every select chain resolves to the next queued rows. */
function fakeTx(selects: unknown[][]) {
  const inserted: Record<string, unknown>[] = [];
  const chain = (rows: unknown[]) => {
    const query: Record<string, unknown> = {};
    for (const method of ["from", "where", "orderBy", "limit"]) {
      query[method] = () => query;
    }
    // biome-ignore lint/suspicious/noThenProperty: a thenable query, like drizzle's
    query.then = (resolve: (value: unknown) => unknown) => resolve(rows);
    return query;
  };
  const tx = {
    select: () => chain(selects.shift() ?? []),
    selectDistinct: () => chain(selects.shift() ?? []),
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        inserted.push(values);
        return { returning: async () => [{ id: "new-version" }] };
      },
    }),
    delete: () => ({ where: async () => {} }),
  };
  return { tx, inserted };
}

describe("automatic snapshots on save", () => {
  const before = (elements = [createElement("sticky", { text: "old" })]) => ({
    id: "board-1",
    workspaceId: "ws-1",
    contentYjs: Buffer.from(encodeBoardState(elements)),
    updatedAt: minutesAgo(30),
    updatedById: "editor",
  });

  it("snapshots the state before the save when the newest version is old", async () => {
    const { tx, inserted } = fakeTx([
      [{ id: "v1", createdAt: minutesAgo(15), contentHash: "other" }],
      [{ actorId: "editor" }, { actorId: "helper" }],
      [{ id: "new-version", kind: "auto" }],
    ]);
    const board = before();
    // biome-ignore lint/suspicious/noExplicitAny: fake transaction
    await expect(takeAutoVersion(tx as any, board, now)).resolves.toBe(true);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      whiteboardId: "board-1",
      kind: "auto",
      createdById: "editor",
      elementCount: 1,
      savedAt: board.updatedAt,
      createdAt: now,
    });
    expect(inserted[0]?.contributorIds).toEqual(["editor", "helper"]);
  });

  it("skips within the interval, for empty boards and for unchanged content", async () => {
    const recent = fakeTx([
      [{ id: "v1", createdAt: minutesAgo(2), contentHash: "x" }],
    ]);
    // biome-ignore lint/suspicious/noExplicitAny: fake transaction
    expect(await takeAutoVersion(recent.tx as any, before(), now)).toBe(false);

    const empty = fakeTx([[]]);
    // biome-ignore lint/suspicious/noExplicitAny: fake transaction
    expect(await takeAutoVersion(empty.tx as any, before([]), now)).toBe(false);

    const board = before();
    const decoded = readVersionContent({
      elements: readElements(
        (() => {
          const doc = new Y.Doc();
          Y.applyUpdate(doc, board.contentYjs);
          return doc;
        })(),
      ),
      settings: DEFAULT_BOARD_SETTINGS,
    });
    const same = fakeTx([
      [
        {
          id: "v1",
          createdAt: minutesAgo(60),
          contentHash: snapshotHash(decoded),
        },
      ],
    ]);
    // biome-ignore lint/suspicious/noExplicitAny: fake transaction
    expect(await takeAutoVersion(same.tx as any, board, now)).toBe(false);
    expect(same.inserted).toHaveLength(0);
  });

  it("never snapshots a board that was never saved", async () => {
    const { tx } = fakeTx([]);
    expect(
      // biome-ignore lint/suspicious/noExplicitAny: fake transaction
      await takeAutoVersion(tx as any, { ...before(), contentYjs: null }, now),
    ).toBe(false);
  });

  it("never fails the save when the snapshot fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const tx = {
      transaction: async () => {
        throw new Error("disk full");
      },
    };
    // biome-ignore lint/suspicious/noExplicitAny: fake transaction
    expect(await takeAutoVersionSafely(tx as any, before())).toBe(false);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("takes the snapshot in a savepoint", async () => {
    const { tx: savepoint, inserted } = fakeTx([
      [],
      [],
      [{ id: "new-version", kind: "auto" }],
    ]);
    const tx = {
      transaction: (run: (inner: unknown) => Promise<boolean>) =>
        run(savepoint),
    };
    // biome-ignore lint/suspicious/noExplicitAny: fake transaction
    expect(await takeAutoVersionSafely(tx as any, before())).toBe(true);
    expect(inserted).toHaveLength(1);
  });
});
