import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthToggle } from "./toggle";

const cfg = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/hooks/queries/config/use-get-config", () => ({
  default: () => cfg,
}));

afterEach(() => {
  cleanup();
  cfg.data = {};
});

describe("AuthToggle", () => {
  it("hides the way to sign-up when registration is off", () => {
    cfg.data = { disableRegistration: true };
    render(
      <AuthToggle
        linkText="Create account"
        linkTo="/auth/sign-up"
        message=""
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps the way back to sign-in when registration is off", () => {
    cfg.data = { disableRegistration: true, disablePasswordRegistration: true };
    render(<AuthToggle linkText="Sign in" linkTo="/auth/sign-in" message="" />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/auth/sign-in",
    );
  });
});
