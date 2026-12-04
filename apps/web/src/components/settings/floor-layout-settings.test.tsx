import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDeviceDensityStore } from "@/store/device-density";
import { useUserPreferencesStore } from "@/store/user-preferences";
import FloorLayoutSettings from "./floor-layout-settings";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
  localStorage.clear();
  useUserPreferencesStore.setState({ density: "standard" });
  useDeviceDensityStore.setState({ floor: false });
});

afterEach(() => {
  cleanup();
});

function accountSwitch() {
  return screen.getByRole("switch", {
    name: "settings:preferencesPage.floorLayout",
  });
}

function deviceSwitch() {
  return screen.getByRole("switch", {
    name: "settings:preferencesPage.floorLayoutDevice",
  });
}

describe("FloorLayoutSettings", () => {
  it("turns the account's floor layout on and off", () => {
    render(<FloorLayoutSettings />);
    expect(accountSwitch()).not.toBeChecked();

    fireEvent.click(accountSwitch());
    expect(useUserPreferencesStore.getState().density).toBe("floor");
    expect(accountSwitch()).toBeChecked();

    fireEvent.click(accountSwitch());
    expect(useUserPreferencesStore.getState().density).toBe("standard");
  });

  it("keeps the device switch in this browser only", () => {
    render(<FloorLayoutSettings />);
    fireEvent.click(deviceSwitch());

    expect(useDeviceDensityStore.getState().floor).toBe(true);
    // The account preference (synced to the server) is untouched.
    expect(useUserPreferencesStore.getState().density).toBe("standard");
    expect(
      JSON.parse(localStorage.getItem("device-density") ?? "null")?.state,
    ).toEqual({ floor: true });
    // The account row says the device switch overrides it.
    expect(
      screen.getByText("settings:preferencesPage.floorLayoutDeviceOn"),
    ).toBeInTheDocument();
  });
});
