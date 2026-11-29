import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ pathname: "/dashboard/settings/workspace" }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children?: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useLocation: ({
    select,
  }: {
    select: (location: { pathname: string }) => string;
  }) => select({ pathname: m.pathname }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/common/layout", () => ({ default: () => null }));
vi.mock("@/components/context-panel/panel-slot", () => ({
  ContextPanelSlot: () => null,
}));
vi.mock("@/components/settings/settings-nav", () => ({
  SettingsInlineNav: () => null,
  SettingsPanelNav: () => null,
  settingsAreaFromPath: () => "workspace",
  useSettingsAreaLabels: () => ({}),
}));

import { SettingsBack } from "./settings-frame";

afterEach(cleanup);

describe("SettingsBack", () => {
  it("leads from one webhook back to the webhooks list", () => {
    m.pathname = "/dashboard/settings/workspace/webhooks/hook-1";
    render(<SettingsBack />);
    const back = screen.getByRole("link", {
      name: "settings:workspaceWebhooks.back",
    });
    expect(back.getAttribute("href")).toBe(
      "/dashboard/settings/workspace/webhooks",
    );
  });

  it("shows nothing on the webhooks list or other settings pages", () => {
    for (const pathname of [
      "/dashboard/settings/workspace/webhooks",
      "/dashboard/settings/workspace/general",
      "/dashboard/settings/account/information",
    ]) {
      m.pathname = pathname;
      const { container, unmount } = render(<SettingsBack />);
      expect(container.querySelector("a")).toBeNull();
      unmount();
    }
  });
});
