import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  useDeleteOrder,
  useDeleteWorkCenter,
  useImportWorkCenters,
  useUpdateOrder,
} from "./use-maintenance-mutations";

vi.mock("@/fetchers/maintenance/maintenance", () => ({
  deleteOrder: vi.fn(async () => ({ deleted: true })),
  deleteWorkCenter: vi.fn(async () => ({ deleted: false, references: [] })),
  importWorkCenters: vi.fn(async () => ({
    dryRun: true,
    created: 0,
    updated: 0,
    problems: [],
  })),
  updateOrder: vi.fn(async () => ({ id: "o1" })),
}));
vi.mock("@/lib/save-file", () => ({ saveFile: vi.fn() }));

function setup<T>(hook: () => T) {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const { result } = renderHook(hook, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  const keys = () =>
    invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));
  return { result, keys, queryClient };
}

describe("maintenance mutations", () => {
  it("refresh every maintenance query after a write", async () => {
    const { result, keys } = setup(() => useDeleteWorkCenter());
    await act(async () => {
      await result.current.mutateAsync("w1");
    });
    expect(keys()).toEqual(['["maintenance"]']);
  });

  it("don't ask for a deleted order again while its page is still open", async () => {
    const { result, queryClient } = setup(() => useDeleteOrder());
    const asked: string[] = [];
    const watch = (queryKey: string[]) =>
      new QueryObserver(queryClient, {
        queryKey,
        initialData: {},
        staleTime: 60_000,
        queryFn: async () => {
          asked.push(queryKey.join("/"));
          return {};
        },
      }).subscribe(() => {});
    const stops = [
      ["maintenance", "order", "o1"],
      ["maintenance", "parts", "order", "o1"],
      ["maintenance", "order", "o2"],
      ["maintenance", "orders", "ws"],
    ].map(watch);
    await act(async () => {
      await result.current.mutateAsync("o1");
    });
    expect(asked).toEqual(["maintenance/order/o2", "maintenance/orders/ws"]);
    // Coming back to the page asks again, and gets the not-found screen.
    expect(
      queryClient.getQueryState(["maintenance", "order", "o1"])?.isInvalidated,
    ).toBe(true);
    for (const stop of stops) stop();
  });

  it("leave the cache alone after an import check", async () => {
    const { result, keys } = setup(() => useImportWorkCenters("ws"));
    await act(async () => {
      await result.current.mutateAsync({ csv: "name\nA", dryRun: true });
    });
    expect(keys()).toEqual([]);
  });

  it("ask for a task refresh on order writes, since orders are tasks", async () => {
    const { result, queryClient } = setup(() => useUpdateOrder());
    await act(async () => {
      await result.current.mutateAsync({ id: "o1", json: { impact: "down" } });
    });
    const [mutation] = queryClient.getMutationCache().getAll();
    expect(mutation?.options.meta).toEqual({ refreshTaskQueries: true });
  });
});
