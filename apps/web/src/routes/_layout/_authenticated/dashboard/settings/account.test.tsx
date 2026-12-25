import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "./account";

const m = vi.hoisted(() => ({
  sessionError: false,
  user: null as { id: string } | null,
  refetchUser: vi.fn(),
  invalidate: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { $store: { notify: m.notify } },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    options,
    useRouteContext: () => ({ sessionError: m.sessionError }),
  }),
  Outlet: () => <p>account page</p>,
  redirect: (to: object) => to,
  useRouter: () => ({ invalidate: m.invalidate }),
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  default: () => ({ user: m.user, refetchUser: m.refetchUser }),
}));
vi.mock("@/components/ui/error-display", () => ({
  ErrorDisplay: ({ onRetry }: { onRetry: () => void }) => (
    <button type="button" onClick={onRetry}>
      retry
    </button>
  ),
}));

const AccountSettings = Route.options.component as ComponentType;

beforeEach(() => {
  m.sessionError = false;
  m.user = null;
});
afterEach(cleanup);

describe("account settings", () => {
  it("opens the profile at the group's own address, and only there", () => {
    const open = (pathname: string) =>
      (Route.options.beforeLoad as (context: object) => void)({
        location: { pathname },
      });
    expect(() => open("/dashboard/settings/account")).toThrow(
      expect.objectContaining({
        to: "/dashboard/settings/account/information",
      }),
    );
    expect(() => open("/dashboard/settings/account/security")).not.toThrow();
  });

  it("offers a retry instead of an empty profile when the server doesn't answer", () => {
    m.sessionError = true;
    render(<AccountSettings />);
    expect(screen.queryByText("account page")).toBeNull();
    fireEvent.click(screen.getByText("retry"));
    expect(m.refetchUser).toHaveBeenCalled();
    expect(m.invalidate).toHaveBeenCalled();
    expect(m.notify.mock.calls).toEqual([["$listOrg"], ["$activeOrgSignal"]]);
  });

  it("shows the page to someone already signed in", () => {
    m.sessionError = true;
    m.user = { id: "u1" };
    render(<AccountSettings />);
    expect(screen.getByText("account page")).toBeTruthy();
  });

  it("shows no error while signing out", () => {
    render(<AccountSettings />);
    expect(screen.getByText("account page")).toBeTruthy();
  });
});
