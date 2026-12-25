import { MutationObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import queryClient from "./index";

const auth = vi.hoisted(() => ({ stillSignedIn: vi.fn() }));
vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/realtime-session", () => ({
  stillSignedIn: auth.stillSignedIn,
}));

describe("a refused request (401)", () => {
  afterEach(() => {
    queryClient.clear();
    vi.useRealTimers();
  });

  it("loads again when a new session replaced the old one, without looping", async () => {
    vi.useFakeTimers();
    auth.stillSignedIn.mockResolvedValue(true);
    const load = vi
      .fn()
      .mockRejectedValueOnce(new HttpError(401, "Unauthorized"))
      .mockResolvedValueOnce("codes");
    await queryClient
      .fetchQuery({ queryKey: ["a"], queryFn: load })
      .catch(() => {});
    await vi.advanceTimersByTimeAsync(10);
    expect(queryClient.getQueryData(["a"])).toBe("codes");

    const refused = vi.fn().mockRejectedValue(new HttpError(401, "No"));
    await queryClient
      .fetchQuery({ queryKey: ["b"], queryFn: refused })
      .catch(() => {});
    await vi.advanceTimersByTimeAsync(5_000);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("does not load again when the session has ended", async () => {
    auth.stillSignedIn.mockResolvedValue(false);
    const load = vi.fn().mockRejectedValue(new HttpError(401, "No"));
    await queryClient
      .fetchQuery({ queryKey: ["c"], queryFn: load })
      .catch(() => {});
    await Promise.resolve();
    expect(auth.stillSignedIn).toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
  });
});

/** Runs a mutation through the shared client's mutation cache. */
async function run(options: {
  variables?: unknown;
  meta?: Record<string, unknown>;
  fail?: boolean;
}) {
  const mutation = queryClient.getMutationCache().build(queryClient, {
    mutationFn: async () => {
      if (options.fail) throw new Error("failed");
      return {};
    },
    meta: options.meta,
  });
  await mutation.execute(options.variables ?? {}).catch(() => {});
}

const taskQueryKey = ["task-query", "w1", "p1", "rows", {}];

describe("task query refresh after mutations", () => {
  let invalidate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    queryClient.clear();
    invalidate = vi.spyOn(queryClient, "invalidateQueries");
  });

  afterEach(() => {
    invalidate.mockRestore();
    vi.useRealTimers();
  });

  it("leaves task lists alone after mutations that cannot change tasks", async () => {
    await run({ variables: { commentId: "c1", body: "Hi" } });
    await vi.advanceTimersByTimeAsync(200);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("refreshes them once after a burst of opted-in mutations", async () => {
    await run({ meta: { refreshTaskQueries: true } });
    await run({ meta: { refreshTaskQueries: true }, fail: true });
    await vi.advanceTimersByTimeAsync(200);
    // One refresh: the task query results plus My work.
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it("refreshes after an edit that patched a cached row, opted in or not", async () => {
    queryClient.setQueryData(taskQueryKey, {
      tasks: { t1: { id: "t1", title: "Old" } },
    });
    await run({ variables: { id: "t1", title: "New" }, fail: true });
    expect(
      queryClient.getQueryData<{ tasks: Record<string, { title: string }> }>(
        taskQueryKey,
      )?.tasks.t1?.title,
    ).toBe("New");
    await vi.advanceTimersByTimeAsync(200);
    expect(invalidate).toHaveBeenCalled();
  });

  it("does not refresh for an edit-shaped mutation of something else", async () => {
    await run({ variables: { id: "page-1", title: "A page" } });
    await vi.advanceTimersByTimeAsync(200);
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe("retrying a failed load", () => {
  const retry = queryClient.getDefaultOptions().queries?.retry as (
    failureCount: number,
    error: unknown,
  ) => boolean;

  it("says at once that a record is missing or not yours", () => {
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(retry(0, new HttpError(status, "no")), `${status}`).toBe(false);
    }
  });

  it("tries again when waiting can help, at most twice", () => {
    for (const status of [408, 429, 500, 503]) {
      expect(retry(0, new HttpError(status, "later")), `${status}`).toBe(true);
      expect(retry(2, new HttpError(status, "later"))).toBe(false);
    }
    expect(retry(0, new Error("Failed to fetch"))).toBe(false);
  });
});

describe("a mutation that starts", () => {
  it("is shown as pending before the next click can arrive", async () => {
    vi.useFakeTimers();
    try {
      const observer = new MutationObserver(queryClient, {
        mutationFn: () => new Promise<void>(() => {}),
      });
      const seen: boolean[] = [];
      const stop = observer.subscribe((result) => seen.push(result.isPending));
      void observer.mutate();
      // Microtasks only: no timer has run.
      await Promise.resolve();
      expect(seen).toContain(true);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
