import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useHintsStore } from "@/components/tips/hints-store";
import { GITHUB_REPOSITORY_URL } from "@/constants/urls";
import { HelpMenu } from "./shell-menus";

const state = vi.hoisted(() => ({
  config: undefined as { sourceCodeUrl: string } | undefined,
  feedback: false,
  openFeedback: vi.fn(),
  ai: false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/components/version-display", () => ({
  APP_VERSION: "1.0.0",
  CHANGELOG_URL: "https://example.com/changelog",
}));
vi.mock("@/hooks/queries/config/use-get-config", () => ({
  default: () => ({ data: state.config }),
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "w1" } }),
}));
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => ({ available: state.ai }),
}));
vi.mock("@/components/ai-people/page-help-dialog", () => ({
  PageHelpDialog: ({ page }: { page?: string }) => (
    <div role="dialog">{`help for ${page}`}</div>
  ),
}));
vi.mock("@/components/feedback/feedback-host", () => ({
  useFeedbackAvailable: () => state.feedback,
}));
vi.mock("@/components/feedback/feedback-dialog-store", () => ({
  openFeedbackDialog: state.openFeedback,
}));

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  state.config = undefined;
  state.feedback = false;
  state.ai = false;
  state.openFeedback.mockReset();
});

async function openHelp() {
  render(<HelpMenu trigger={<button type="button">help</button>} />);
  fireEvent.click(screen.getByRole("button", { name: "help" }));
  return screen.findByRole("menuitem", { name: "navigation:shell.sourceCode" });
}

describe("HelpMenu source code link", () => {
  it("opens the instance's source code from the config", async () => {
    state.config = { sourceCodeUrl: "https://git.example.com/acme/margaya" };
    const item = await openHelp();
    expect(item.closest("a") ?? item).toHaveAttribute(
      "href",
      "https://git.example.com/acme/margaya",
    );
  });

  it("falls back to the official repository before the config loads", async () => {
    const item = await openHelp();
    expect(item.closest("a") ?? item).toHaveAttribute(
      "href",
      GITHUB_REPOSITORY_URL,
    );
  });
});

describe("HelpMenu Ask about this page", () => {
  const name = "ai:people.help.menu";

  it("is absent while AI is off", async () => {
    await openHelp();
    expect(screen.queryByRole("menuitem", { name })).toBeNull();
  });

  it("asks about the page that is open", async () => {
    state.ai = true;
    window.history.pushState({}, "", "/dashboard/settings/workspace/printing");
    await openHelp();
    fireEvent.click(screen.getByRole("menuitem", { name }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "help for settings.printing",
    );
    window.history.pushState({}, "", "/");
  });
});

describe("HelpMenu Send feedback", () => {
  it("opens the feedback dialog when the instance has feedback on", async () => {
    state.feedback = true;
    await openHelp();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "settings:feedback.send.menuItem" }),
    );
    expect(state.openFeedback).toHaveBeenCalled();
  });

  it("is absent when the instance has feedback off", async () => {
    await openHelp();
    expect(
      screen.queryByRole("menuitem", {
        name: "settings:feedback.send.menuItem",
      }),
    ).toBeNull();
  });
});

describe("HelpMenu About Margaya", () => {
  it("shows the version and links the source and the third-party notices", async () => {
    state.config = { sourceCodeUrl: "https://git.example.com/acme/margaya" };
    await openHelp();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "navigation:shell.about" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("navigation:shell.aboutTitle");
    const notices = screen.getByRole("link", {
      name: /navigation:shell.thirdPartyNotices/,
    });
    expect(notices).toHaveAttribute("href", "/third-party-notices.txt");
    expect(
      screen.getByRole("link", { name: /navigation:shell.sourceCode/ }),
    ).toHaveAttribute("href", "https://git.example.com/acme/margaya");
  });
});

describe("HelpMenu hints", () => {
  const show = /^tips:bulb\.show/;
  const hide = /^tips:bulb\.hide/;

  it("is the one hint entry, and says what it will do", async () => {
    useHintsStore.setState({ on: [], current: "u1:board" });
    await openHelp();
    fireEvent.click(screen.getByRole("menuitem", { name: show }));
    expect(useHintsStore.getState().on).toEqual(["u1:board"]);
    cleanup();
    await openHelp();
    fireEvent.click(screen.getByRole("menuitem", { name: hide }));
    expect(useHintsStore.getState().on).toEqual([]);
  });

  it("is absent on a screen without hints", async () => {
    useHintsStore.setState({ on: [], current: null });
    await openHelp();
    expect(screen.queryByRole("menuitem", { name: show })).toBeNull();
  });
});
