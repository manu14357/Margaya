import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSingleFlight } from "./use-single-flight";

describe("useSingleFlight", () => {
  it("drops calls made while one is running, then takes the next", async () => {
    let finish = () => {};
    const run = vi.fn(
      (_text: string) =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = renderHook(() => useSingleFlight(run));
    const first = result.current("a");
    void result.current("a");
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish();
      await first;
    });
    void result.current("b");
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith("b");
  });

  it("takes the next call after a failure", async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error("no"));
    const { result } = renderHook(() => useSingleFlight(run));
    await expect(result.current()).rejects.toThrow("no");
    run.mockResolvedValue(undefined);
    await result.current();
    expect(run).toHaveBeenCalledTimes(2);
  });
});
