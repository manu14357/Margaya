import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  workspaceId: "ws-1",
  workspaces: [{ id: "ws-1" }] as { id: string }[] | null,
  pending: false,
  activeId: "ws-1" as string | undefined,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    useParams: () => ({ workspaceId: m.workspaceId }),
  }),
  Link: ({ to, children, ...props }: { to: string; children?: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  Navigate: () => null,
  Outlet: () => <div>workspace screens</div>,
  useLocation: ({ select }: { select: (l: { pathname: string }) => string }) =>
    select({ pathname: `/dashboard/workspace/${m.workspaceId}` }),
  useRouter: () => ({ history: { canGoBack: () => false, back: vi.fn() } }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/common/layout", () => {
  const Layout = ({ children }: { children: ReactNode }) => <>{children}</>;
  Layout.Content = ({ children }: { children: ReactNode }) => <>{children}</>;
  return { default: Layout };
});
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/hooks/queries/workspace-users/use-active-workspace-user", () => ({
  useGetActiveWorkspaceUser: () => ({ data: { role: "member" } }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useListOrganizations: () => ({ data: m.workspaces, isPending: m.pending }),
    useActiveOrganization: () => ({
      data: m.activeId ? { id: m.activeId } : null,
    }),
  },
}));

import { Route } from "./$workspaceId";

const Screen = (Route as unknown as { component: () => ReactNode }).component;

afterEach(cleanup);

describe("workspace route", () => {
  it("shows the screens for one of the person's workspaces", () => {
    Object.assign(m, { workspaceId: "ws-1", pending: false, activeId: "ws-1" });
    render(<Screen />);
    expect(screen.getByText("workspace screens")).toBeInTheDocument();
  });

  it("shows not found, with a way home, for an unknown id", () => {
    Object.assign(m, {
      workspaceId: "bogus",
      pending: false,
      activeId: "ws-1",
    });
    render(<Screen />);
    expect(screen.queryByText("workspace screens")).toBeNull();
    expect(
      screen.getByText("navigation:page.workspaceNotFoundTitle"),
    ).toBeInTheDocument();
    expect(
      screen
        .getByRole("link", { name: "common:states.error.goHome" })
        .getAttribute("href"),
    ).toBe("/dashboard");
  });

  it("waits for the list, and trusts a just-created active workspace", () => {
    Object.assign(m, { workspaceId: "bogus", pending: true });
    render(<Screen />);
    expect(screen.getByText("workspace screens")).toBeInTheDocument();
    cleanup();
    Object.assign(m, {
      workspaceId: "ws-new",
      pending: false,
      activeId: "ws-new",
    });
    render(<Screen />);
    expect(screen.getByText("workspace screens")).toBeInTheDocument();
  });
});
