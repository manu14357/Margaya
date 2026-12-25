import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useAiTextStream } from "./use-ai-text-stream";

const DONE = {
  stop: "end_turn" as const,
  usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
  costMicros: 0,
  model: "m",
};

describe("useAiTextStream", () => {
  it("says when the answer ran out of room", async () => {
    const { result } = renderHook(() => useAiTextStream());
    await act(() =>
      result.current.start(async (handlers) => {
        handlers.onDelta?.("Half");
        handlers.onDone?.({ ...DONE, stop: "max_tokens" });
        return "Half";
      }),
    );
    expect(result.current).toMatchObject({ status: "done", cutOff: true });

    await act(() =>
      result.current.start(async (handlers) => {
        handlers.onDelta?.("Whole");
        handlers.onDone?.(DONE);
        return "Whole";
      }),
    );
    expect(result.current).toMatchObject({ status: "done", cutOff: false });
  });

  it("never takes an answer whose connection ended early for a whole one", async () => {
    const { result } = renderHook(() => useAiTextStream());
    await act(() =>
      result.current.start(async (handlers) => {
        handlers.onDelta?.("Half an ans");
        return "Half an ans";
      }),
    );
    expect(result.current).toMatchObject({ status: "done", cutOff: true });

    await act(() => result.current.start(async () => ""));
    expect(result.current).toMatchObject({
      status: "error",
      errorKey: "ai:errors.AI_PROVIDER_ERROR",
    });
  });

  it("names a lost connection", async () => {
    const { result } = renderHook(() => useAiTextStream());
    await act(() =>
      result.current.start(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    expect(result.current).toMatchObject({
      status: "error",
      errorKey: "common:error.messages.network",
    });
  });
});
