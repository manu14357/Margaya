import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SetupLayout } from "./setup-layout";

const signOut = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/common/logo", () => ({ Logo: () => null }));
vi.mock("@/hooks/mutations/use-sign-out", () => ({ default: () => signOut }));

afterEach(() => {
  cleanup();
  signOut.mutate.mockReset();
});

describe("SetupLayout", () => {
  it("always offers a way out: signing out", () => {
    render(
      <SetupLayout progress={{ current: 1, total: 3 }}>
        <p>step</p>
      </SetupLayout>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "auth:onboarding.signOut" }),
    );
    expect(signOut.mutate).toHaveBeenCalledTimes(1);
  });

  it("keeps the phone header tight enough for the step name", () => {
    render(
      <SetupLayout progress={{ current: 2, total: 3 }} stepName="First project">
        <p>step</p>
      </SetupLayout>,
    );

    const label = screen.getByText(/First project/).closest("span.truncate");
    expect(label?.textContent).toBe("auth:onboarding.progress · First project");
    // At 390px the 16px and 12px gaps cut the name to "First proj…".
    expect(screen.getByRole("banner").className).toContain("gap-2 ");
    expect(label?.parentElement?.className).toContain("gap-2 sm:gap-3");
  });
});
