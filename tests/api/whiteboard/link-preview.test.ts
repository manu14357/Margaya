import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadWhiteboard: vi.fn(),
  assertCanEdit: vi.fn(),
}));

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../apps/api/src/whiteboard/shared", () => ({
  loadWhiteboard: mocks.loadWhiteboard,
}));
vi.mock(
  "../../../apps/api/src/whiteboard/controllers/update-whiteboard",
  () => ({
    assertCanEdit: mocks.assertCanEdit,
  }),
);

const { getWhiteboardLinkPreview } = await import(
  "../../../apps/api/src/whiteboard/link-preview"
);
const { linkPreviews } = await import(
  "../../../apps/api/src/page/link-preview"
);
const { PageTitleError } = await import(
  "../../../apps/api/src/utils/fetch-page-title"
);
const { resetRateLimitMemory } = await import(
  "../../../apps/api/src/utils/rate-limit"
);

const caller = { userId: "u1" } as Parameters<
  typeof getWhiteboardLinkPreview
>[0]["caller"];
const metadata = {
  url: "https://example.com/final",
  title: "Example",
  description: "A page",
  siteName: null,
  iconUrl: null,
  imageUrl: null,
};
const realFetch = linkPreviews.fetch;
const ask = () =>
  getWhiteboardLinkPreview({
    whiteboardId: "wb1",
    url: "https://example.com/",
    caller,
  });

beforeEach(() => {
  resetRateLimitMemory();
  linkPreviews.enabled = true;
  mocks.loadWhiteboard.mockResolvedValue({ id: "wb1" });
  mocks.assertCanEdit.mockReturnValue(undefined);
});

afterEach(() => {
  linkPreviews.fetch = realFetch;
  vi.clearAllMocks();
});

describe("whiteboard link previews", () => {
  it("answers the metadata under the URL that was asked for", async () => {
    linkPreviews.fetch = vi.fn().mockResolvedValue(metadata);
    await expect(ask()).resolves.toEqual({
      ...metadata,
      url: "https://example.com/",
    });
  });

  it("checks the board can be edited before reading anything", async () => {
    linkPreviews.fetch = vi.fn();
    mocks.assertCanEdit.mockImplementation(() => {
      throw Object.assign(new Error("locked"), { status: 409 });
    });
    await expect(ask()).rejects.toMatchObject({ status: 409 });
    expect(linkPreviews.fetch).not.toHaveBeenCalled();
  });

  it("is 503 when previews are off and 422 when the page can't be read", async () => {
    linkPreviews.enabled = false;
    await expect(ask()).rejects.toMatchObject({ status: 503 });
    linkPreviews.enabled = true;
    linkPreviews.fetch = vi
      .fn()
      .mockRejectedValue(new PageTitleError("refused"));
    await expect(ask()).rejects.toMatchObject({ status: 422 });
  });

  it("limits each user to 30 previews a minute", async () => {
    linkPreviews.fetch = vi.fn().mockResolvedValue(metadata);
    for (let index = 0; index < 30; index++) await ask();
    await expect(ask()).rejects.toMatchObject({ status: 429 });
  });
});
