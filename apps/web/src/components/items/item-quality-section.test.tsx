import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ItemQualitySection } from "./item-quality-section";
import { suppliersToAsk } from "./item-quote-request-dialog";

const m = vi.hoisted(() => ({
  apps: ["quality"] as string[],
  plans: true,
  issues: true,
  planQuery: undefined as unknown,
  issueQuery: undefined as unknown,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    className,
  }: {
    children?: React.ReactNode;
    to: string;
    className?: string;
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadInspectionPlans: () => m.plans,
    canReadQualityIssues: () => m.issues,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/quality/use-inspection", () => ({
  useInspectionPlans: (_ws: string, query: unknown, enabled: boolean) => {
    m.planQuery = enabled ? query : undefined;
    return {
      isPending: false,
      data: {
        plans: [
          {
            id: "pl1",
            number: "IP-1",
            name: "Incoming check",
            revision: 2,
            status: "active",
            usage: "receipt",
          },
        ],
      },
    };
  },
}));
vi.mock("@/hooks/queries/quality/use-quality", () => ({
  useIssues: (_ws: string, query: unknown, enabled: boolean) => {
    m.issueQuery = enabled ? query : undefined;
    return {
      isPending: false,
      data: {
        issues: [
          {
            id: "is1",
            number: "NCR-4",
            severity: "major",
            task: { title: "Burr on edge", status: "In progress" },
          },
        ],
        nextCursor: "next",
      },
    };
  },
}));

beforeEach(() => {
  m.apps = ["quality"];
  m.plans = true;
  m.issues = true;
  m.planQuery = undefined;
  m.issueQuery = undefined;
});
afterEach(cleanup);

describe("ItemQualitySection", () => {
  it("shows the control plan, the item's inspection plans and its open NCRs", () => {
    render(<ItemQualitySection workspaceId="w1" itemId="i1" />);
    expect(screen.getByText("items:quality.controlPlan")).toBeTruthy();
    expect(screen.getByText("Incoming check")).toBeTruthy();
    expect(screen.getByText("Burr on edge")).toBeTruthy();
    expect(screen.getByText("items:quality.moreIssues")).toBeTruthy();
    expect(m.planQuery).toEqual({ itemId: "i1" });
    expect(m.issueQuery).toMatchObject({ itemId: "i1", status: "open" });
  });

  it("leaves out what the person may not read", () => {
    m.plans = false;
    render(<ItemQualitySection workspaceId="w1" itemId="i1" />);
    expect(screen.queryByText("items:quality.controlPlan")).toBeNull();
    expect(screen.queryByText("Incoming check")).toBeNull();
    expect(screen.getByText("Burr on edge")).toBeTruthy();
    expect(m.planQuery).toBeUndefined();
  });

  it("shows nothing while Quality is off", () => {
    m.apps = [];
    const { container } = render(
      <ItemQualitySection workspaceId="w1" itemId="i1" />,
    );
    expect(container.textContent).toBe("");
    expect(m.issueQuery).toBeUndefined();
  });
});

describe("suppliersToAsk", () => {
  it("asks each active supplier that still sells the item once", () => {
    expect(
      suppliersToAsk([
        { active: true, supplier: { id: "a", status: "active" } },
        { active: true, supplier: { id: "a", status: "active" } },
        { active: false, supplier: { id: "b", status: "active" } },
        { active: true, supplier: { id: "c", status: "inactive" } },
        { active: true, supplier: { id: "d", status: "active" } },
      ]),
    ).toEqual(["a", "d"]);
  });
});
