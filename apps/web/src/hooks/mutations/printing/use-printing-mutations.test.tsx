import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { printingKeys } from "@/hooks/queries/printing/use-printing";
import { useDeleteLabelTemplate } from "./use-printing-mutations";

const { remove } = vi.hoisted(() => ({ remove: vi.fn() }));
vi.mock("@/fetchers/printing/printing", () => ({
  deleteLabelTemplate: remove,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("deleting a label design", () => {
  it("refreshes the list but never asks for the deleted design again", async () => {
    remove.mockResolvedValue(undefined);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const design = vi.fn(async () => ({ id: "d1" }));
    const list = vi.fn(async () => ({ templates: [] }));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    // The open designer: the design and the list are both on screen.
    const { result } = renderHook(
      () => {
        const one = useQuery({
          queryKey: printingKeys.template("w", "d1"),
          queryFn: design,
        });
        const all = useQuery({
          queryKey: printingKeys.templates("w"),
          queryFn: list,
        });
        return { one, all, remove: useDeleteLabelTemplate("w") };
      },
      { wrapper },
    );
    await waitFor(() => expect(result.current.one.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.all.isSuccess).toBe(true));

    await act(async () => {
      await result.current.remove.mutateAsync("d1");
    });

    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(design).toHaveBeenCalledTimes(1);
    client.clear();
  });
});
