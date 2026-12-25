import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskFullPage } from "./ask-full-page";

const mocks = vi.hoisted(() => ({
  availability: { available: false, isPending: false } as {
    available: boolean;
    isPending: boolean;
    data?: {
      instanceEnabled: boolean;
      workspaceEnabled: boolean;
      canUse: boolean;
    };
  },
  sharedDevice: false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => mocks.availability,
}));
vi.mock("@/lib/shared-device", () => ({
  isSharedDeviceMode: () => mocks.sharedDevice,
}));
vi.mock("@/components/common/layout", () => {
  const Layout = () => null;
  Layout.TopBar = ({ title }: { title: string }) => (
    <header data-slot="top-bar">
      <h1>{title}</h1>
    </header>
  );
  return { default: Layout };
});

afterEach(() => {
  cleanup();
  mocks.sharedDevice = false;
});

describe("AskFullPage", () => {
  it("keeps a top bar, the window's title row, when AI is unavailable", () => {
    mocks.availability = { available: false, isPending: false };
    const { container } = render(<AskFullPage />);
    expect(container.querySelector("[data-slot='top-bar']")).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: "ai:ask.title" }),
    ).toBeInTheDocument();
    expect(screen.getByText("ai:ask.fullPageUnavailable")).toBeInTheDocument();
  });

  it("says when AI is on but this person's role can't use it", () => {
    mocks.availability = {
      available: false,
      isPending: false,
      data: { instanceEnabled: true, workspaceEnabled: true, canUse: false },
    };
    render(<AskFullPage />);
    expect(screen.getByText("ai:off.noAccess")).toBeInTheDocument();
  });

  it("centres the unavailable message instead of leaving it under the top bar", () => {
    mocks.availability = { available: false, isPending: false };
    const { container } = render(<AskFullPage />);
    const message = screen.getByText("ai:ask.fullPageUnavailable");
    expect(message).toHaveClass("m-auto");
    // The empty chat slot would otherwise grow and push the message up.
    const slot = message.nextElementSibling;
    expect(slot).toHaveClass("hidden");
    expect(slot).not.toHaveClass("flex-1");
    expect(container.querySelectorAll(".flex-1")).toHaveLength(1);
  });

  it("keeps the title row, and claims nothing, until availability is known", () => {
    mocks.availability = { available: false, isPending: true };
    const { container } = render(<AskFullPage />);
    expect(container.querySelector("[data-slot='top-bar']")).not.toBeNull();
    expect(screen.queryByText("ai:ask.fullPageUnavailable")).toBeNull();
  });

  it("says AI is unavailable on a shared device, which never asks", () => {
    mocks.sharedDevice = true;
    mocks.availability = { available: false, isPending: true };
    render(<AskFullPage />);
    expect(screen.getByText("ai:ask.fullPageUnavailable")).toBeInTheDocument();
  });

  it("leaves the top row to the chat's own header when AI is available", () => {
    mocks.availability = { available: true, isPending: false };
    const { container } = render(<AskFullPage />);
    expect(container.querySelector("[data-slot='top-bar']")).toBeNull();
    expect(screen.getByRole("heading", { name: "ai:ask.title" })).toHaveClass(
      "sr-only",
    );
  });
});
