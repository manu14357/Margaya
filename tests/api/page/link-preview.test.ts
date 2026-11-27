import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadVisiblePage: vi.fn(),
  assertCanEdit: vi.fn(),
}));

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../apps/api/src/page/controllers/shared", () => ({
  loadVisiblePage: mocks.loadVisiblePage,
}));
vi.mock("../../../apps/api/src/page/controllers/update-page", () => ({
  assertCanEdit: mocks.assertCanEdit,
}));

const { getPageLinkPreview, linkPreviews } = await import(
  "../../../apps/api/src/page/link-preview"
);
const { PageTitleError } = await import(
  "../../../apps/api/src/utils/fetch-page-title"
);
const { resetRateLimitMemory } = await import(
  "../../../apps/api/src/utils/rate-limit"
);

const caller = { userId: "u1" } as Parameters<
  typeof getPageLinkPreview
>[0]["caller"];
const metadata = {
  url: "https://example.com/final",
  title: "Example",
  description: null,
  siteName: "Example",
  iconUrl: "https://example.com/favicon.ico",
  imageUrl: null,
};
const realFetch = linkPreviews.fetch;

beforeEach(() => {
  resetRateLimitMemory();
  linkPreviews.enabled = true;
  mocks.loadVisiblePage.mockResolvedValue({ id: "pg1" });
  mocks.assertCanEdit.mockReturnValue(undefined);
});

afterEach(() => {
  linkPreviews.fetch = realFetch;
  vi.clearAllMocks();
});

describe("page link previews", () => {
  it("answers the metadata under the URL that was asked for", async () => {
    linkPreviews.fetch = vi.fn().mockResolvedValue(metadata);
    await expect(
      getPageLinkPreview({
        pageId: "pg1",
        url: "https://example.com/",
        caller,
      }),
    ).resolves.toEqual({ ...metadata, url: "https://example.com/" });
    expect(mocks.assertCanEdit).toHaveBeenCalledWith({ id: "pg1" }, caller);
  });

  it("checks that the caller can edit before reading anything", async () => {
    const fetch = vi.fn();
    linkPreviews.fetch = fetch;
    mocks.assertCanEdit.mockImplementation(() => {
      throw Object.assign(new Error("No"), { status: 403 });
    });
    await expect(
      getPageLinkPreview({ pageId: "pg1", url: "https://x.test/", caller }),
    ).rejects.toMatchObject({ status: 403 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answers 422 for a link that can't be read, 503 when turned off", async () => {
    linkPreviews.fetch = vi
      .fn()
      .mockRejectedValue(new PageTitleError("destination"));
    await expect(
      getPageLinkPreview({ pageId: "pg1", url: "http://10.0.0.1/", caller }),
    ).rejects.toMatchObject({ status: 422 });

    linkPreviews.enabled = false;
    await expect(
      getPageLinkPreview({ pageId: "pg1", url: "https://x.test/", caller }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it("limits each user to 30 previews a minute", async () => {
    linkPreviews.fetch = vi.fn().mockResolvedValue(metadata);
    for (let index = 0; index < 30; index++) {
      await getPageLinkPreview({
        pageId: "pg1",
        url: "https://x.test/",
        caller,
      });
    }
    await expect(
      getPageLinkPreview({ pageId: "pg1", url: "https://x.test/", caller }),
    ).rejects.toMatchObject({ status: 429 });
  });
});
