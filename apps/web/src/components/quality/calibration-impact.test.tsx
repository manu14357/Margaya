import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GaugeDetail } from "@/fetchers/quality/quality";
import { CalibrationImpactSection } from "./calibration-impact";

const m = vi.hoisted(() => ({
  enabled: undefined as boolean | undefined,
  mayCreate: true,
  data: undefined as unknown,
  dialog: undefined as unknown,
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadInspectionPlans: () => true,
    canCreateQualityIssues: () => m.mayCreate,
  }),
}));
vi.mock("@/hooks/queries/quality/use-analysis", () => ({
  useCalibrationImpact: (_ws: string, _id: string, enabled: boolean) => {
    m.enabled = enabled;
    return { data: enabled ? m.data : undefined, isError: false };
  },
}));
vi.mock("./issue-form-dialog", () => ({
  IssueFormDialog: (props: { defaults: unknown }) => {
    m.dialog = props.defaults;
    return <div role="dialog" />;
  },
}));

const gauge = (result: "pass" | "fail") =>
  ({
    registerItemId: "g1",
    number: "GA-0001",
    name: "Micrometer",
    records: [{ result }],
  }) as unknown as GaugeDetail;
const show = (result: "pass" | "fail") =>
  render(<CalibrationImpactSection workspaceId="w1" gauge={gauge(result)} />);
const ncr = () =>
  screen.queryByRole("button", { name: "quality:calibrationImpact.openNcr" });

beforeEach(() => {
  m.mayCreate = true;
  m.dialog = undefined;
  m.data = {
    failedAt: "2026-12-10T10:00:00Z",
    since: "2026-11-01T10:00:00Z",
    more: false,
    results: Array.from({ length: 12 }, (_, index) => ({
      kind: "lot",
      recordId: `l${index % 2}`,
      projectId: null,
      number: `IL-000${index % 2}`,
      subject: "Q-SHAFT",
      characteristic: "Diameter",
      value: "10 mm",
      result: "pass",
      recordedAt: "2026-12-01T10:00:00Z",
    })),
  };
});
afterEach(cleanup);

describe("results in doubt", () => {
  it("asks nothing and shows nothing while the gauge passes", () => {
    const { container } = show("pass");
    expect(m.enabled).toBe(false);
    expect(container.innerHTML).toBe("");
  });

  it("lists ten first, then all", () => {
    show("fail");
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    fireEvent.click(
      screen.getByRole("button", { name: /calibrationImpact.showAll/ }),
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(12);
  });

  it("starts an NCR that names the gauge and each record once", () => {
    show("fail");
    fireEvent.click(ncr() as HTMLElement);
    const { description } = m.dialog as { description: string };
    expect(description).toContain("GA-0001 Micrometer");
    expect(description).toContain('"records":"IL-0000, IL-0001"');
    cleanup();
    m.mayCreate = false;
    show("fail");
    expect(ncr()).toBeNull();
  });
});
