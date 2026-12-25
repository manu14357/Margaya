import { QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import queryClient from "@/query-client";
import { isRefreshFailed } from "./failed-refresh";

vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));

/** A list on screen that loaded once, and what its next load answers. */
async function listOnScreen(
  next: () => Promise<string[]>,
  meta?: Record<string, unknown>,
) {
  const load = vi.fn(next).mockResolvedValueOnce(["WO-1"]);
  const observer = new QueryObserver(queryClient, {
    queryKey: ["list"],
    queryFn: load,
    retry: false,
    meta,
  });
  const stop = observer.subscribe(() => {});
  await vi.waitFor(() => expect(observer.getCurrentResult().data).toBeTruthy());
  const query = queryClient.getQueryCache().find({ queryKey: ["list"] });
  if (!query) throw new Error("no query");
  return { observer, query, stop };
}

describe("a refresh that fails", () => {
  afterEach(() => queryClient.clear());

  it("keeps the rows on screen and is known as failed until one works", async () => {
    let answer: () => Promise<string[]> = () =>
      Promise.reject(new HttpError(503, "Busy"));
    const { observer, query, stop } = await listOnScreen(() => answer());
    await observer.refetch();
    const result = observer.getCurrentResult();
    expect(result.isError).toBe(false);
    expect(result.data).toEqual(["WO-1"]);
    expect(isRefreshFailed(query)).toBe(true);
    // It loads again when the page is opened next time.
    expect(query.state.isInvalidated).toBe(true);

    answer = () => Promise.resolve(["WO-2"]);
    await observer.refetch();
    expect(observer.getCurrentResult().data).toEqual(["WO-2"]);
    expect(isRefreshFailed(query)).toBe(false);
    stop();
  });

  it("still says that a record is gone", async () => {
    const { observer, query, stop } = await listOnScreen(() =>
      Promise.reject(new HttpError(404, "Not found")),
    );
    await observer.refetch();
    expect(observer.getCurrentResult().isError).toBe(true);
    expect(isRefreshFailed(query)).toBe(false);
    stop();
  });

  it("leaves it to a screen that shows its own note", async () => {
    const { observer, stop } = await listOnScreen(
      () => Promise.reject(new Error("Failed to fetch")),
      { showsRefreshErrors: true },
    );
    await observer.refetch();
    expect(observer.getCurrentResult().isError).toBe(true);
    stop();
  });

  it("is an error when nothing was loaded before", async () => {
    const observer = new QueryObserver(queryClient, {
      queryKey: ["first"],
      queryFn: () => Promise.reject(new Error("Failed to fetch")),
      retry: false,
    });
    const stop = observer.subscribe(() => {});
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().isError).toBe(true),
    );
    stop();
  });
});
