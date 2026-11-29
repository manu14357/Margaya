import enUS from "@i18n/en-US.json";
import { cleanup, render, screen } from "@testing-library/react";
import i18next from "i18next";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import OverviewTab from "./overview-tab";

const i18n = i18next.createInstance();

beforeAll(async () => {
  await i18n.init({
    lng: "en-US",
    resources: { "en-US": enUS },
    defaultNS: "common",
    interpolation: { escapeValue: false },
  });
});

const overview = vi.hoisted(() => ({
  data: null as unknown,
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      String(i18n.t(key, options as never)),
  }),
}));
vi.mock("./analytics-context", () => ({
  useAnalyticsScope: () => ({ workspaceId: "ws-1", projectIds: [] }),
}));
vi.mock("@/hooks/queries/analytics/use-analytics-overview", () => ({
  useAnalyticsOverview: () => ({
    data: overview.data,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));
vi.mock("./project-progress-card", () => ({ default: () => null }));
vi.mock("./group-donut-card", () => ({ default: () => null }));
vi.mock("./workload-card", () => ({ default: () => null }));

afterEach(() => cleanup());

function withMembers(byRole: { role: string; count: number }[]) {
  overview.data = {
    members: {
      total: byRole.reduce((sum, entry) => sum + entry.count, 0),
      byRole,
    },
    projects: { total: 1 },
    tasks: {
      backlog: 0,
      unstarted: 0,
      started: 0,
      completed: 0,
      overdue: 0,
      progress: 0,
    },
  };
}

describe("OverviewTab members tile", () => {
  it("says one viewer, not one viewers", () => {
    withMembers([
      { role: "owner", count: 1 },
      { role: "admin", count: 1 },
      { role: "member", count: 1 },
      { role: "viewer", count: 1 },
    ]);
    render(<OverviewTab />);
    expect(screen.getByText("2 admins · 1 viewer")).toBeInTheDocument();
  });

  it("uses the singular admin and plural viewers where they apply", () => {
    withMembers([
      { role: "owner", count: 1 },
      { role: "viewer", count: 3 },
    ]);
    render(<OverviewTab />);
    expect(screen.getByText("1 admin · 3 viewers")).toBeInTheDocument();
  });
});
