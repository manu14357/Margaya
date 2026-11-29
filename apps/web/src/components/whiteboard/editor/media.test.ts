import {
  type AttachmentElement,
  type BookmarkElement,
  readElements,
} from "@margaya/whiteboard";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { BoardController } from "./controller";
import {
  cardLink,
  downloadAttachment,
  insertAttachments,
  insertBookmark,
  MAX_FILES_AT_ONCE,
} from "./media";

const controllers: BoardController[] = [];

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
  vi.restoreAllMocks();
});

function board(isPublic = false) {
  const doc = new Y.Doc();
  const controller = new BoardController({
    doc,
    awareness: null,
    readOnly: false,
    user: { id: "me", name: "Me", color: "#2563eb" },
    whiteboardId: "b",
    theme: "light",
    imageUrl: (id) => `/assets/${id}`,
    isPublic,
  });
  const notice = vi.fn(() => undefined);
  controller.callbacks = { notice };
  controllers.push(controller);
  return { controller, doc, notice };
}

const file = (name: string, type: string) =>
  new File(["0123456789"], name, { type });

describe("file cards", () => {
  it("uploads files and writes a card for each that made it", async () => {
    const { controller, doc, notice } = board();
    const upload = vi
      .fn()
      .mockResolvedValueOnce({
        assetId: "asset1",
        mimeType: "application/pdf",
        size: 10,
      })
      .mockRejectedValueOnce(new Error("storage down"));
    const added = await insertAttachments(
      controller,
      [file("Plan.pdf", "application/pdf"), file("b.zip", "application/zip")],
      { x: 100, y: 100 },
      upload,
    );
    expect(added).toBe(1);
    const cards = readElements(doc) as AttachmentElement[];
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      type: "attachment",
      assetId: "asset1",
      name: "Plan.pdf",
      mimeType: "application/pdf",
      size: 10,
    });
    expect(notice).toHaveBeenCalledWith("uploadFailed");
    expect(controller.state.selectedIds).toEqual([cards[0]?.id]);
  });

  it("takes at most ten files at once and none on a public board", async () => {
    const { controller } = board();
    const upload = vi.fn().mockResolvedValue({
      assetId: "a",
      mimeType: "text/plain",
      size: 1,
    });
    const many = Array.from({ length: 12 }, (_, index) =>
      file(`${index}.txt`, "text/plain"),
    );
    await insertAttachments(controller, many, { x: 0, y: 0 }, upload);
    expect(upload).toHaveBeenCalledTimes(MAX_FILES_AT_ONCE);
    const view = board(true);
    expect(
      await insertAttachments(
        view.controller,
        [file("a.txt", "text/plain")],
        { x: 0, y: 0 },
        upload,
      ),
    ).toBe(0);
    expect(view.notice).toHaveBeenCalledWith("imagesOff");
  });

  it("downloads a file under its own name", async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const fetchImpl = vi.fn(
      async () => new Response("bytes", { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await downloadAttachment("/assets/a", "Plan.pdf", fetchImpl)).toBe(
      true,
    );
    expect(fetchImpl).toHaveBeenCalledWith("/assets/a", {
      credentials: "include",
    });
    expect(click).toHaveBeenCalled();
    const failing = vi.fn(
      async () => new Response("", { status: 404 }),
    ) as unknown as typeof fetch;
    expect(await downloadAttachment("/assets/b", "x", failing)).toBe(false);
  });
});

type Box = { x: number; y: number; width: number; height: number };
const overlapping = (a: Box, b: Box) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

describe("placing cards that no pointer placed", () => {
  it("puts cards added one after another side by side, not on top", async () => {
    const { controller, doc } = board();
    for (const n of [1, 2, 3]) {
      insertBookmark(
        controller,
        {
          url: `https://example.com/${n}`,
          title: `Card ${n}`,
          description: "",
        },
        null,
      );
    }
    const upload = vi
      .fn()
      .mockResolvedValue({ assetId: "a", mimeType: "text/plain", size: 10 });
    await insertAttachments(
      controller,
      [file("a.txt", "text/plain")],
      null,
      upload,
    );
    const placed = readElements(doc) as Box[];
    expect(placed).toHaveLength(4);
    for (const [index, a] of placed.entries()) {
      for (const b of placed.slice(index + 1)) {
        expect(overlapping(a, b)).toBe(false);
      }
    }
  });

  it("keeps a card where the pointer put it", () => {
    const { controller, doc } = board();
    const at = { x: 500, y: 300 };
    insertBookmark(
      controller,
      { url: "https://example.com/1", title: "", description: "" },
      at,
    );
    insertBookmark(
      controller,
      { url: "https://example.com/2", title: "", description: "" },
      at,
    );
    const [a, b] = readElements(doc) as Box[];
    expect(a).toMatchObject({ x: b?.x, y: b?.y });
  });
});

describe("link cards", () => {
  it("puts a link card on the board", () => {
    const { controller, doc } = board();
    insertBookmark(
      controller,
      { url: "https://example.com", title: "Example", description: "" },
      { x: 0, y: 0 },
    );
    const [card] = readElements(doc) as BookmarkElement[];
    expect(card).toMatchObject({
      type: "bookmark",
      url: "https://example.com",
      title: "Example",
    });
  });

  it("accepts web pages only", () => {
    expect(cardLink("example.com/a")).toBe("https://example.com/a");
    expect(cardLink("https://example.com")).toBe("https://example.com");
    expect(cardLink("mailto:a@b.co")).toBeNull();
    expect(cardLink("javascript:alert(1)")).toBeNull();
  });
});
