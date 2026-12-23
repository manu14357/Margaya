import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendOrQueue = vi.hoisted(() => vi.fn());
vi.mock("@/lib/offline-tasks/runtime", () => ({ sendOrQueue }));
vi.mock("@/fetchers/service/jobs", () => ({}));
vi.mock("@/fetchers/service/field", () => ({ logJobTime: vi.fn() }));
vi.mock("@/hooks/queries/app-record/use-app-record", () => ({
  appRecordKeys: { all: ["records"] },
}));
vi.mock("@/hooks/queries/service/use-jobs", () => ({
  jobKeys: { one: (...key: string[]) => key },
}));
vi.mock("@/hooks/queries/time-entry/use-get-running-time-entry", () => ({
  RUNNING_TIME_ENTRY_KEY: "running",
}));

const { useJobMutations, useLogJobTime } = await import("./use-job-mutations");

const offline = { projectId: "p1", summary: "SJ-1" };
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

describe("a technician's changes without a connection", () => {
  beforeEach(() => {
    sendOrQueue.mockReset().mockResolvedValue({ queued: true, item: {} });
    onlineManager.setOnline(false);
  });
  afterEach(() => onlineManager.setOnline(true));

  it("reach the outbox instead of pausing", async () => {
    const { result } = renderHook(() => useJobMutations("w1", "j1", offline), {
      wrapper,
    });
    result.current.move.mutate({ action: "start", input: {} });
    result.current.work.mutate({ findings: "Worn seal" });
    result.current.addPart.mutate({ kind: "part", quantity: "1" } as never);
    result.current.complete.mutate({ resolution: "Done" } as never);
    await waitFor(() => expect(sendOrQueue).toHaveBeenCalledTimes(4));
    expect(
      sendOrQueue.mock.calls.map(([call]) => call.change.kind).sort(),
    ).toEqual([
      "service.complete",
      "service.move",
      "service.part",
      "service.work",
    ]);
  });

  it("keep the time with the moment the work ended", async () => {
    const { result } = renderHook(() => useLogJobTime("w1", "j1", offline), {
      wrapper,
    });
    const saved = await result.current.mutateAsync({ minutes: 25, note: null });
    expect(saved.queued).toBe(true);
    const { payload } = sendOrQueue.mock.calls[0]?.[0].change ?? {};
    expect(payload.input.minutes).toBe(25);
    expect(Date.parse(payload.input.endedAt)).not.toBeNaN();
  });
});
