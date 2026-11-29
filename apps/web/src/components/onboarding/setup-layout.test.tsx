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
});
