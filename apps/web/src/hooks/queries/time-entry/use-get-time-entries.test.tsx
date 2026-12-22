import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import useGetTimeEntriesByTaskId from "./use-get-time-entries";

const fetchEntries = vi.hoisted(() => vi.fn(async () => []));
vi.mock("@/fetchers/time-entry/get-time-entries", () => ({
  default: fetchEntries,
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

afterEach(() => {
  cleanup();
  fetchEntries.mockClear();
});

describe("useGetTimeEntriesByTaskId", () => {
  it("asks for the entries by default", async () => {
    renderHook(() => useGetTimeEntriesByTaskId("t1"), { wrapper });
    await waitFor(() => expect(fetchEntries).toHaveBeenCalledWith("t1"));
  });

  // A service job in a project without time tracking: the API answers 403.
  it("does not ask while the project does not track time", async () => {
    const { result } = renderHook(
      () => useGetTimeEntriesByTaskId("t1", { enabled: false }),
      { wrapper },
    );
    await new Promise((done) => setTimeout(done, 20));
    expect(fetchEntries).not.toHaveBeenCalled();
    expect(result.current.fetchStatus).toBe("idle");
  });
});
