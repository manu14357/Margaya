import { readdirSync } from "node:fs";
import path from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRecordedVisits } from "@/hooks/mutations/recent-visit/use-record-visit";
import {
  RECORD_VISIT_AFTER_MS,
  RecordVisits,
  recordOfPath,
} from "./record-visits";

const m = vi.hoisted(() => ({
  pathname: "",
  record: vi.fn(async () => ({})),
  noProjects: false,
}));
vi.mock("@tanstack/react-router", () => ({
  useLocation: () => m.pathname,
}));
vi.mock("@/fetchers/recent-visit/record-recent-visit", () => ({
  default: m.record,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    cannotReadProjects: () => m.noProjects,
    isCheckingPermissions: false,
  }),
}));

const W = "/dashboard/workspace/w1";
const stay = (ms = RECORD_VISIT_AFTER_MS) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  resetRecordedVisits();
  m.record.mockClear();
  m.noProjects = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("recordOfPath", () => {
  it("reads the record from the address", () => {
    expect(recordOfPath(`${W}/production/orders/o1`)).toEqual({
      workspaceId: "w1",
      entityId: "work_order:o1",
    });
    expect(recordOfPath(`${W}/service/customers/c1/`)?.entityId).toBe(
      "customer:c1",
    );
  });

  it("leaves lists, tasks, people and other pages alone", () => {
    for (const other of [
      "/production",
      "/production/floor/operations/x",
      "/project/p1/board",
      "/people/person/u1",
      "/constructor/toString/x",
    ])
      expect(recordOfPath(W + other)).toBeNull();
  });

  it("knows every record page of the modules", () => {
    // Pages that show something else than one app record.
    const others = [
      "costing/project",
      "people/contractors",
      "people/person",
      "quality/control-plans",
      "training/courses",
      "training/learn",
    ];
    const root = path.resolve(
      import.meta.dirname,
      "../../routes/_layout/_authenticated/dashboard/workspace/$workspaceId",
    );
    const pages = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "project")
      .flatMap((entry) =>
        readdirSync(path.join(root, entry.name), { recursive: true }).map(
          (file) =>
            `${entry.name}/${String(file).replaceAll("\\", "/")}`.replaceAll(
              /_?\.tsx$|_(?=\/)/g,
              "",
            ),
        ),
      )
      .map((file) => file.match(/^([a-z-]+\/[a-z-]+)[/.]\$[A-Za-z]+$/)?.[1])
      .filter((page): page is string => Boolean(page))
      .filter((page) => !others.includes(page));
    expect(pages.length).toBeGreaterThan(30);
    const missing = pages.filter((page) => !recordOfPath(`${W}/${page}/x`));
    expect(missing).toEqual([]);
  });
});

describe("RecordVisits", () => {
  it("records a record once somebody stays on it", () => {
    m.pathname = `${W}/items/item/i1`;
    const { rerender } = render(<RecordVisits />);
    stay(RECORD_VISIT_AFTER_MS - 100);
    expect(m.record).not.toHaveBeenCalled();
    m.pathname = `${W}/sales/orders/s1`;
    rerender(<RecordVisits />);
    stay();
    expect(m.record).toHaveBeenCalledExactlyOnceWith({
      workspaceId: "w1",
      entityType: "app_record",
      entityId: "sales_order:s1",
    });
  });

  it("asks nothing for a role that may not read projects", () => {
    m.noProjects = true;
    m.pathname = `${W}/items/item/i1`;
    render(<RecordVisits />);
    stay();
    expect(m.record).not.toHaveBeenCalled();
  });
});
