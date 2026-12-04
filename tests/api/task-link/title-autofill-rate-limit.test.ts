import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../apps/api/src/task-link/write", () => ({
  publishLinkEvent: vi.fn(),
}));

const { LINK_TITLE_FETCHES_PER_MINUTE, linkTitleAutofill, scheduleLinkTitle } =
  await import("../../../apps/api/src/task-link/title-autofill");
const { resetRateLimitMemory } = await import(
  "../../../apps/api/src/utils/rate-limit"
);

const original = { ...linkTitleAutofill };

const link = (userId: string, index: number) => ({
  linkId: `link-${userId}-${index}`,
  url: `https://example.com/${index}`,
  taskId: "task-1",
  projectId: "project-1",
  userId,
});

beforeEach(() => {
  // One API instance without Redis: the in-memory count.
  vi.stubEnv("REDIS_URL", "");
  vi.stubEnv("REDIS_SENTINELS", "");
  vi.stubEnv("REDIS_CLUSTER_NODES", "");
  resetRateLimitMemory();
});

afterEach(() => {
  Object.assign(linkTitleAutofill, original);
  vi.unstubAllEnvs();
  resetRateLimitMemory();
});

describe("link title fetch rate limit", () => {
  it("skips the fetch once a person passes the limit, per person", async () => {
    // No title: the fill stops before touching the database.
    const fetchTitle = vi.fn(async () => null);
    Object.assign(linkTitleAutofill, { enabled: true, fetchTitle });

    for (let index = 0; index < LINK_TITLE_FETCHES_PER_MINUTE + 5; index++) {
      await scheduleLinkTitle(link("user-a", index));
    }
    expect(fetchTitle).toHaveBeenCalledTimes(LINK_TITLE_FETCHES_PER_MINUTE);

    // Someone else still gets titles.
    await scheduleLinkTitle(link("user-b", 0));
    expect(fetchTitle).toHaveBeenCalledTimes(LINK_TITLE_FETCHES_PER_MINUTE + 1);
    expect(fetchTitle).toHaveBeenLastCalledWith("https://example.com/0");
  });

  it("starts counting again in the next minute", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-07T10:00:05Z"));
      const fetchTitle = vi.fn(async () => null);
      Object.assign(linkTitleAutofill, { enabled: true, fetchTitle });
      for (let index = 0; index <= LINK_TITLE_FETCHES_PER_MINUTE; index++) {
        await scheduleLinkTitle(link("user-a", index));
      }
      expect(fetchTitle).toHaveBeenCalledTimes(LINK_TITLE_FETCHES_PER_MINUTE);

      vi.setSystemTime(new Date("2026-12-07T10:01:05Z"));
      await scheduleLinkTitle(link("user-a", 99));
      expect(fetchTitle).toHaveBeenCalledTimes(
        LINK_TITLE_FETCHES_PER_MINUTE + 1,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("neither counts nor fetches while auto-fill is off", async () => {
    const fetchTitle = vi.fn(async () => null);
    Object.assign(linkTitleAutofill, { enabled: false, fetchTitle });
    for (let index = 0; index < LINK_TITLE_FETCHES_PER_MINUTE + 1; index++) {
      await scheduleLinkTitle(link("user-a", index));
    }
    expect(fetchTitle).not.toHaveBeenCalled();

    Object.assign(linkTitleAutofill, { enabled: true });
    await scheduleLinkTitle(link("user-a", 0));
    expect(fetchTitle).toHaveBeenCalledTimes(1);
  });
});
