import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { invalidatePlantOnHint } from "./plant-realtime";

function client() {
  const queryClient = new QueryClient();
  const spy = vi.spyOn(queryClient, "invalidateQueries");
  return { queryClient, spy };
}

describe("invalidatePlantOnHint", () => {
  it("refetches the workspace's counts on a plant hint", () => {
    const { queryClient, spy } = client();
    invalidatePlantOnHint(queryClient, {
      type: "PRODUCTION_CHANGED",
      workspaceId: "ws-1",
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["plant-summary", "ws-1"] });
  });

  it("refetches on a record hint and on apps switching", () => {
    const { queryClient, spy } = client();
    invalidatePlantOnHint(queryClient, {
      type: "SOMETHING_CHANGED",
      workspaceId: "ws-1",
      recordType: "work_order",
    });
    invalidatePlantOnHint(queryClient, { type: "WORKSPACE_APPS_UPDATED" });
    expect(spy).toHaveBeenNthCalledWith(1, {
      queryKey: ["plant-summary", "ws-1"],
    });
    expect(spy).toHaveBeenNthCalledWith(2, { queryKey: ["plant-summary"] });
  });

  it("ignores hints that cannot move a count", () => {
    const { queryClient, spy } = client();
    invalidatePlantOnHint(queryClient, {
      type: "NOTIFICATION_CREATED",
      workspaceId: "ws-1",
    });
    expect(spy).not.toHaveBeenCalled();
  });
});
