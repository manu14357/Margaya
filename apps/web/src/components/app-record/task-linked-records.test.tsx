import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type Task from "@/types/task";
import TaskLinkedRecords from "./task-linked-records";

const m = vi.hoisted(() => ({
  enabled: ["quality"] as string[],
  records: [] as unknown[],
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ enabledKeys: m.enabled }),
}));
vi.mock("@/hooks/queries/app-record/use-app-record", () => ({
  useTaskRecords: () => ({ data: { records: m.records }, isError: false }),
}));

const task = { id: "t1" } as Task;
const renderSlot = () =>
  render(
    <TaskLinkedRecords
      task={task}
      layout="stack"
      projectId="p1"
      workspaceId="w1"
    />,
  );

afterEach(() => {
  cleanup();
  m.enabled = ["quality"];
  m.records = [];
});

describe("TaskLinkedRecords", () => {
  it("lists linked records with their number, linking to each", () => {
    m.records = [
      {
        recordType: "quality_issue",
        id: "i1",
        number: "NCR-26-0001",
        title: "Bore out of tolerance",
        path: "quality/issues/i1",
        archived: false,
      },
    ];
    renderSlot();
    const list = screen.getByRole("list", {
      name: "records:taskRecords.title",
    });
    expect(list.textContent).toContain("NCR-26-0001");
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "/dashboard/workspace/w1/quality/issues/i1",
    );
  });

  it("renders nothing without linked records or without any module on", () => {
    const { container } = renderSlot();
    expect(container.innerHTML).toBe("");
    cleanup();
    m.enabled = [];
    m.records = [{ recordType: "gauge", id: "g1", title: "G", path: "x" }];
    expect(renderSlot().container.innerHTML).toBe("");
  });
});
