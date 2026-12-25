import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeyboardShortcutsProvider } from "@/hooks/use-keyboard-shortcuts";
import { InboxShortcuts } from "./inbox-shortcuts";

const m = vi.hoisted(() => ({ navigate: vi.fn(), onDevice: false }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => m.navigate }));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "w1" } }),
}));
vi.mock("@/lib/shared-device", () => ({
  useSharedDeviceMode: () => m.onDevice,
}));

afterEach(() => {
  cleanup();
  m.navigate.mockReset();
  m.onDevice = false;
});

const press = (...keys: string[]) => {
  for (const key of keys) fireEvent.keyDown(document.body, { key });
};
const show = () =>
  render(
    <KeyboardShortcutsProvider>
      <InboxShortcuts />
    </KeyboardShortcutsProvider>,
  );

describe("InboxShortcuts", () => {
  it("opens the inbox with the bell's keys", () => {
    show();
    press("n", "i");
    press("n", "o");
    expect(m.navigate).toHaveBeenCalledTimes(2);
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId/inbox",
      params: { workspaceId: "w1" },
    });
  });

  it("does nothing on a shared device", () => {
    m.onDevice = true;
    show();
    press("n", "i");
    expect(m.navigate).not.toHaveBeenCalled();
  });
});
