import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

// A public host that never answers: the request only ends when its signal
// aborts, so how long a read waits is exactly its time budget.
vi.mock("node:https", () => {
  const get = (
    _url: URL,
    options: { signal: AbortSignal },
    _onResponse: unknown,
  ) => {
    const request = new EventEmitter();
    options.signal.addEventListener("abort", () => {
      request.emit("error", new Error("aborted"));
    });
    return request;
  };
  return { default: { get }, get };
});

const { fetchPageTitle, pageTitleLimits } = await import(
  "../../../apps/api/src/utils/fetch-page-title"
);
const { fetchPageMetadata } = await import(
  "../../../apps/api/src/utils/page-metadata"
);

const original = { ...pageTitleLimits };

afterEach(() => {
  Object.assign(pageTitleLimits, original);
});

async function elapsed(read: () => Promise<unknown>) {
  const start = performance.now();
  const error = await read().catch((caught: unknown) => caught);
  return { error, ms: performance.now() - start };
}

describe("link read time budgets", () => {
  it("gives link cards a longer budget than task link titles", async () => {
    expect(pageTitleLimits.previewTimeoutMs).toBeGreaterThanOrEqual(8_000);
    expect(pageTitleLimits.timeoutMs).toBeLessThan(
      pageTitleLimits.previewTimeoutMs,
    );
  });

  it("times a card preview with the preview budget, a title with its own", async () => {
    pageTitleLimits.timeoutMs = 20;
    pageTitleLimits.previewTimeoutMs = 250;

    const title = await elapsed(() => fetchPageTitle("https://93.184.215.14/"));
    expect(title.error).toMatchObject({ reason: "timeout" });
    expect(title.ms).toBeLessThan(200);

    const card = await elapsed(() =>
      fetchPageMetadata("https://93.184.215.14/"),
    );
    expect(card.error).toMatchObject({ reason: "timeout" });
    expect(card.ms).toBeGreaterThanOrEqual(240);
  });

  it("still refuses private destinations before any wait", async () => {
    const card = await elapsed(() => fetchPageMetadata("https://10.0.0.1/"));
    expect(card.error).toMatchObject({ reason: "destination" });
    expect(card.ms).toBeLessThan(100);
  });
});
