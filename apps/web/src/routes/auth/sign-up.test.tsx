import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  search: {} as Record<string, unknown>,
  hasUsers: true,
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { signIn: {}, getLastUsedLoginMethod: () => null },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  useSearch: () => m.search,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/hooks/queries/config/use-get-config", () => ({
  default: () => ({ data: m.config, isLoading: false }),
}));
vi.mock("@/hooks/queries/instance/use-instance-status", () => ({
  default: () => ({ data: { hasUsers: m.hasUsers }, isLoading: false }),
}));
vi.mock("@/components/auth/layout", () => ({
  AuthLayout: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/auth/sign-up-form", () => ({
  SignUpForm: () => <p>password form</p>,
}));
vi.mock("@/components/auth/toggle", () => ({ AuthToggle: () => null }));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const { Route } = await import("./sign-up");

function show(
  config: Record<string, unknown>,
  {
    hasUsers = true,
    search = {},
  }: { hasUsers?: boolean; search?: Record<string, unknown> } = {},
) {
  Object.assign(m, { config, hasUsers, search });
  const Page = Route.options.component as ComponentType;
  render(<Page />);
  return screen.queryByText("password form") !== null;
}

describe("the sign-up page's password form", () => {
  afterEach(cleanup);

  it("shows while passwords may be used", () => {
    expect(show({})).toBe(true);
  });

  it.each([
    { disablePasswordRegistration: true },
    { disableLoginForm: true, hasGoogleSignIn: true },
    { requiredSignInProvider: "google", hasGoogleSignIn: true },
  ])("gives way to a note with %j", (config) => {
    expect(show(config)).toBe(false);
    expect(
      screen.getByText("auth:signUp.passwordDisabledAlert"),
    ).toBeInTheDocument();
  });

  it("stays for the first account of a server", () => {
    expect(show({ disableLoginForm: true }, { hasUsers: false })).toBe(true);
  });

  it("serves an invitation only where a password still signs in", () => {
    const search = { invitationId: "i1" };
    const invited = {
      disablePasswordRegistration: true,
      passwordSignUpForInvitations: true,
    };
    expect(show(invited, { search })).toBe(true);
    cleanup();
    expect(show({ ...invited, disableLoginForm: true }, { search })).toBe(
      false,
    );
  });
});
