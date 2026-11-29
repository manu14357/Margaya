import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import { ErrorDisplay } from "./error-display";
import { NotFoundPage } from "./error-fallback";

// "Go back" reads the router's history index from history.state and goes
// back through window.history, so a page without the router works too.
const nav = {
  set canGoBack(value: boolean) {
    window.history.replaceState({ __TSR_index: value ? 1 : 0 }, "");
  },
  back: vi.spyOn(window.history, "back").mockImplementation(() => {}),
};

vi.mock("@tanstack/react-router", () => ({
  isNotFound: () => false,
}));
vi.mock("@/components/desktop/desktop-title-bar", () => ({
  DesktopTitleBar: () => null,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  nav.canGoBack = false;
  nav.back.mockReset();
});

describe("ErrorDisplay", () => {
  it("shows a missing resource as not found, not as a connection problem", () => {
    render(
      <ErrorDisplay error={new HttpError(404, "Failed to fetch tasks")} />,
    );

    expect(screen.getByText("common:states.notFound.title")).toBeTruthy();
    expect(screen.getByText("common:states.notFound.description")).toBeTruthy();
    expect(screen.queryByText("common:error.messages.cors")).toBeNull();
    expect(
      screen.queryByText("common:states.error.troubleshooting"),
    ).toBeNull();
  });

  it("keeps the connection advice for a request that never got an answer", () => {
    render(<ErrorDisplay error={new TypeError("Failed to fetch")} />);

    expect(screen.getByText("common:states.error.title")).toBeTruthy();
    expect(screen.getByText("common:error.messages.cors")).toBeTruthy();
  });

  it("leads away from a missing record instead of retrying it", () => {
    nav.canGoBack = true;
    const retry = vi.fn();
    render(
      <ErrorDisplay error={new HttpError(404, "Not found")} onRetry={retry} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "common:states.error.goBack" }),
    );
    expect(nav.back).toHaveBeenCalledTimes(1);
    // Retry stays available, but second.
    fireEvent.click(
      screen.getByRole("button", { name: "common:states.error.tryAgain" }),
    );
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("offers Go home for a missing record in a fresh tab", () => {
    render(<ErrorDisplay error={new HttpError(404, "Not found")} />);

    expect(
      screen.queryByRole("button", { name: "common:states.error.goBack" }),
    ).toBeNull();
    expect(
      screen.getByText("common:states.error.goHome").closest("a"),
    ).toHaveAttribute("href", "/");
  });

  it("adds Go back to a route-level error only when asked", () => {
    nav.canGoBack = true;
    const { rerender } = render(
      <ErrorDisplay error={new Error("boom")} onRetry={vi.fn()} />,
    );
    expect(
      screen.queryByRole("button", { name: "common:states.error.goBack" }),
    ).toBeNull();

    rerender(
      <ErrorDisplay error={new Error("boom")} goBack onRetry={vi.fn()} />,
    );
    expect(
      screen.getByRole("button", { name: "common:states.error.goBack" }),
    ).toBeTruthy();
  });
});

describe("NotFoundPage", () => {
  it("goes back when the tab came from somewhere in the app", () => {
    nav.canGoBack = true;
    render(<NotFoundPage />);

    fireEvent.click(
      screen.getByRole("button", { name: "common:states.error.goBack" }),
    );
    expect(nav.back).toHaveBeenCalledTimes(1);
    expect(screen.getByText("common:states.error.goHome")).toBeTruthy();
  });

  it("goes home from a shared link or a new tab", () => {
    render(<NotFoundPage />);

    expect(
      screen.queryByRole("button", { name: "common:states.error.goBack" }),
    ).toBeNull();
    expect(
      screen.getByText("common:states.error.goHome").closest("a"),
    ).toHaveAttribute("href", "/");
  });
});
