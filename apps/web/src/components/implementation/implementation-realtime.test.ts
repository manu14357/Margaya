import type { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateImplementationOnHint } from "./implementation-realtime";

const invalidateQueries = vi.fn();
const queryClient = { invalidateQueries } as unknown as QueryClient;

beforeEach(() => {
  invalidateQueries.mockClear();
});

describe("invalidateImplementationOnHint", () => {
  it.each([
    { type: "IMPLEMENTATION_UPDATED" },
    { type: "SITES_UPDATED" },
    { type: "WORKSPACE_APPS_UPDATED" },
    { type: "QUALITY_CHANGED" },
    { type: "ANYTHING", recordType: "item" },
  ])("refreshes the workspace's checklist on $type", (message) => {
    invalidateImplementationOnHint(queryClient, {
      ...message,
      workspaceId: "ws-1",
    });
    expect(invalidateQueries).toHaveBeenCalledExactlyOnceWith({
      queryKey: ["implementation", "ws-1"],
    });
  });

  it("leaves it alone on other hints", () => {
    invalidateImplementationOnHint(queryClient, {
      type: "USER_PROFILE_UPDATED",
      workspaceId: "ws-1",
    });
    expect(invalidateQueries).not.toHaveBeenCalled();
  });
});
