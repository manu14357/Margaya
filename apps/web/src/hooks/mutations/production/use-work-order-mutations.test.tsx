import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { workOrderKeys } from "@/hooks/queries/production/use-work-orders";
import { useProductionSettingsMutations } from "./use-work-order-mutations";

const m = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("@/fetchers/production/work-orders", async (original) => ({
  ...(await original<object>()),
  updateProductionSettings: m.update,
}));

afterEach(cleanup);

it("turns a setting at once and turns it back when the server refuses", async () => {
  const client = new QueryClient();
  const key = workOrderKeys.settings("ws");
  const settings = { requireStopReason: true, autoFinish: false };
  client.setQueryData(key, settings);
  let refuse: (error: Error) => void = () => undefined;
  m.update.mockReturnValue(
    new Promise((_resolve, reject) => {
      refuse = reject;
    }),
  );
  const { result } = renderHook(() => useProductionSettingsMutations("ws"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  act(() => result.current.save.mutate({ requireStopReason: false }));
  await waitFor(() =>
    expect(client.getQueryData(key)).toEqual({
      ...settings,
      requireStopReason: false,
    }),
  );
  act(() => refuse(new Error("no")));
  await waitFor(() => expect(client.getQueryData(key)).toEqual(settings));
});
