import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SharedDeviceAuthError } from "@/fetchers/shared-device/shared-devices";
import { HttpError } from "@/lib/http-error";
import { isSharedDeviceBrowser } from "@/lib/shared-device";
import { SharedDeviceLockScreen } from "./lock-screen";

const { lockScreen, unlock, findBadge } = vi.hoisted(() => ({
  lockScreen: {
    value: {} as { data?: unknown; isLoading: boolean; error: unknown },
  },
  unlock: vi.fn(),
  findBadge: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("@/components/common/logo", () => ({ Logo: () => null }));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/hooks/queries/shared-device/use-shared-devices", () => ({
  useSharedDeviceLockScreen: () => lockScreen.value,
}));
vi.mock("@/fetchers/shared-device/shared-devices", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/fetchers/shared-device/shared-devices")
    >();
  return {
    ...actual,
    unlockSharedDevice: unlock,
    findSharedDeviceBadge: findBadge,
    forgetSharedDevice: vi.fn(),
  };
});

const screenData = {
  device: {
    id: "d1",
    name: "Line 3 tablet",
    location: "Dock 2",
    workspaceId: "w1",
    workspaceName: "Plant",
    projectIds: null,
  },
  enabled: true,
  idleMinutes: 2,
  people: [
    { id: "u1", name: "Ada Fischer" },
    { id: "u2", name: "Bo Lind" },
  ],
};

function pinField() {
  return screen.getByLabelText("settings:sharedDeviceLock.enterPin");
}

describe("SharedDeviceLockScreen", () => {
  afterEach(() => {
    cleanup();
    unlock.mockReset();
    findBadge.mockReset();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("lists people, asks the picked person for a PIN and opens as them", async () => {
    lockScreen.value = { data: screenData, isLoading: false, error: null };
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, replace });
    unlock.mockResolvedValue({
      user: { id: "u2", name: "Bo Lind" },
      workspaceId: "w1",
      projectId: null,
    });

    render(<SharedDeviceLockScreen />);
    expect(isSharedDeviceBrowser()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Bo Lind/ }));

    const unlockButton = screen.getByRole("button", {
      name: "settings:sharedDeviceLock.unlock",
    });
    fireEvent.change(pinField(), { target: { value: "48a15" } });
    // Digits only, and fewer than six can't be sent.
    expect(pinField()).toHaveValue("4815");
    expect(unlockButton).toBeDisabled();

    for (const digit of ["9", "2"]) {
      fireEvent.click(screen.getByRole("button", { name: digit }));
    }
    expect(pinField()).toHaveValue("481592");
    fireEvent.click(unlockButton);

    await waitFor(() =>
      expect(unlock).toHaveBeenCalledWith({ userId: "u2", pin: "481592" }),
    );
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/dashboard/workspace/w1/projects"),
    );
  });

  it("says when the PIN is wrong and clears it", async () => {
    lockScreen.value = { data: screenData, isLoading: false, error: null };
    unlock.mockRejectedValue(
      new SharedDeviceAuthError({ status: 401, code: "WRONG_PIN" }),
    );

    render(<SharedDeviceLockScreen />);
    fireEvent.click(screen.getByRole("button", { name: /Ada Fischer/ }));
    fireEvent.change(pinField(), { target: { value: "481592" } });
    fireEvent.click(
      screen.getByRole("button", { name: "settings:sharedDeviceLock.unlock" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "settings:sharedDeviceLock.errors.wrongPin",
    );
    expect(pinField()).toHaveValue("");
  });

  it("shows the wait after too many wrong PINs", async () => {
    lockScreen.value = { data: screenData, isLoading: false, error: null };
    unlock.mockRejectedValue(
      new SharedDeviceAuthError({
        status: 429,
        code: "LOCKED_OUT",
        retryAfterSeconds: 120,
      }),
    );

    render(<SharedDeviceLockScreen />);
    fireEvent.click(screen.getByRole("button", { name: /Ada Fischer/ }));
    fireEvent.change(pinField(), { target: { value: "481592" } });
    fireEvent.click(
      screen.getByRole("button", { name: "settings:sharedDeviceLock.unlock" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "settings:sharedDeviceLock.errors.lockedOut",
    );
  });

  it("shows the daily cap's wait in hours", async () => {
    lockScreen.value = { data: screenData, isLoading: false, error: null };
    unlock.mockRejectedValue(
      new SharedDeviceAuthError({
        status: 429,
        code: "LOCKED_OUT",
        retryAfterSeconds: 86_400,
      }),
    );

    render(<SharedDeviceLockScreen />);
    fireEvent.click(screen.getByRole("button", { name: /Ada Fischer/ }));
    fireEvent.change(pinField(), { target: { value: "481592" } });
    fireEvent.click(
      screen.getByRole("button", { name: "settings:sharedDeviceLock.unlock" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "settings:sharedDeviceLock.errors.lockedOutHours",
    );
  });

  it("a badge only picks the person; the PIN is still asked", async () => {
    lockScreen.value = { data: screenData, isLoading: false, error: null };
    findBadge.mockResolvedValue({ id: "u1", name: "Ada Fischer" });

    render(<SharedDeviceLockScreen />);
    fireEvent.change(
      screen.getByLabelText("settings:sharedDeviceLock.badgeLabel"),
      { target: { value: "BADGE-7" } },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "settings:sharedDeviceLock.badgeFind",
      }),
    );

    await waitFor(() => expect(findBadge).toHaveBeenCalledWith("BADGE-7"));
    expect(
      await screen.findByLabelText("settings:sharedDeviceLock.enterPin"),
    ).toBeInTheDocument();
    expect(unlock).not.toHaveBeenCalled();
  });

  it("explains a browser that isn't a device and forgets the hint", () => {
    window.localStorage.setItem("margaya:shared-device", "1");
    lockScreen.value = {
      data: undefined,
      isLoading: false,
      error: new HttpError(401, "{}"),
    };

    render(<SharedDeviceLockScreen />);
    expect(
      screen.getByText("settings:sharedDeviceLock.notEnrolledTitle"),
    ).toBeInTheDocument();
    expect(isSharedDeviceBrowser()).toBe(false);
  });

  it("stays locked while the workspace has shared devices off", () => {
    lockScreen.value = {
      data: { ...screenData, enabled: false, people: [] },
      isLoading: false,
      error: null,
    };

    render(<SharedDeviceLockScreen />);
    expect(
      screen.getByText("settings:sharedDeviceLock.turnedOff"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ada/ })).toBeNull();
  });
});
