import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  profile: undefined as
    | {
        paperSize: "a4" | "letter" | null;
        paperSizeAuto: "a4" | "letter" | null;
      }
    | undefined,
  mutate: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values?.paper ? `${key}(${values.paper})` : key,
  }),
}));
vi.mock("@/components/company-profile/company-profile-settings", () => ({
  CompanyProfileSettings: () => <p>company block</p>,
}));
vi.mock("@/hooks/queries/company-profile/use-company-profile", () => ({
  useCompanyProfile: () => ({ data: m.profile }),
}));
vi.mock("@/hooks/mutations/company-profile/use-save-company-profile", () => ({
  useSaveCompanyProfile: () => ({ mutate: m.mutate, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import {
  CompanyDetailsLink,
  WorkspaceGeneralExtras,
} from "./workspace-general-extras";

afterEach(cleanup);
beforeEach(() => {
  m.profile = { paperSize: null, paperSizeAuto: "letter" };
  m.mutate.mockClear();
});

describe("company details and paper in Settings → General", () => {
  it("shows the one company block and the paper automatic picks", () => {
    render(<WorkspaceGeneralExtras workspaceId="w1" canEdit />);
    expect(screen.getByText("company block")).toBeInTheDocument();
    const paper = screen.getByRole("combobox", {
      name: "settings:hub.documents.paper",
    });
    expect(paper).toHaveTextContent(
      "settings:hub.documents.paperAutoIs(settings:hub.documents.paperLetter)",
    );
    expect(paper).not.toHaveAttribute("data-disabled");
  });

  it("says each reader decides while the workspace has no zone", () => {
    m.profile = { paperSize: null, paperSizeAuto: null };
    render(<WorkspaceGeneralExtras workspaceId="w1" canEdit />);
    expect(
      screen.getByRole("combobox", { name: "settings:hub.documents.paper" }),
    ).toHaveTextContent("settings:hub.documents.paperAutoReader");
  });

  it("shows a chosen paper, read-only without the right", () => {
    m.profile = { paperSize: "a4", paperSizeAuto: "letter" };
    render(<WorkspaceGeneralExtras workspaceId="w1" canEdit={false} />);
    const paper = screen.getByRole("combobox", {
      name: "settings:hub.documents.paper",
    });
    expect(paper).toHaveTextContent("settings:hub.documents.paperA4");
    expect(paper).toHaveAttribute("data-disabled");
  });

  it("leads module settings to the one company block", () => {
    render(<CompanyDetailsLink />);
    expect(
      screen.getByRole("link", { name: /settings:hub.documents.openGeneral/ }),
    ).toHaveAttribute("href", "/dashboard/settings/workspace/general");
  });
});
