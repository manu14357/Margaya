import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { taskApprovalKeys } from "@/hooks/queries/task-approval/task-approval-query-keys";
import { handleApprovalHint } from "./realtime";

function setup() {
  const queryClient = new QueryClient();
  const invalidate = vi
    .spyOn(queryClient, "invalidateQueries")
    .mockResolvedValue(undefined);
  const scheduled = new Map<string, () => unknown>();
  const schedule = (key: string, run: () => unknown) => {
    scheduled.set(key, run);
  };
  const keys = () =>
    invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey));
  return { queryClient, invalidate, scheduled, schedule, keys };
}

describe("handleApprovalHint", () => {
  it("refreshes the task's records, history and the project's badges", () => {
    const { queryClient, scheduled, schedule, keys } = setup();
    const handled = handleApprovalHint(
      queryClient,
      { type: "TASK_APPROVALS_UPDATED", projectId: "p1", taskId: "t1" },
      schedule,
    );
    expect(handled).toBe(true);
    expect(keys()).toEqual(
      expect.arrayContaining([
        JSON.stringify(taskApprovalKeys.task("t1")),
        JSON.stringify(["activities", "t1"]),
        JSON.stringify(["task-approval", "mine"]),
      ]),
    );
    // The badge summary waits for the batch.
    expect([...scheduled.keys()]).toEqual(["approval-summary:p1"]);
    scheduled.get("approval-summary:p1")?.();
    expect(keys()).toContain(JSON.stringify(taskApprovalKeys.summary("p1")));
  });

  it("re-reads settings and every open lock when settings change", () => {
    const { queryClient, schedule, keys } = setup();
    expect(
      handleApprovalHint(
        queryClient,
        { type: "APPROVAL_SETTINGS_UPDATED", projectId: "p1", taskId: "" },
        schedule,
      ),
    ).toBe(true);
    expect(keys()).toEqual([
      JSON.stringify(taskApprovalKeys.settings("p1")),
      JSON.stringify(["task-approval", "task"]),
    ]);
  });

  it("lets task edits carry on after refreshing the badges once per batch", () => {
    const { queryClient, scheduled, schedule } = setup();
    for (const taskId of ["t1", "t2"]) {
      expect(
        handleApprovalHint(
          queryClient,
          { type: "TASK_UPDATED", projectId: "p1", taskId },
          schedule,
        ),
      ).toBe(false);
    }
    expect([...scheduled.keys()]).toEqual(["approval-summary:p1"]);
  });

  it("ignores other hints", () => {
    const { queryClient, invalidate, schedule } = setup();
    expect(
      handleApprovalHint(
        queryClient,
        { type: "VIEWS_UPDATED", projectId: "p1" },
        schedule,
      ),
    ).toBe(false);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
