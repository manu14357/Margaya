import { afterEach, describe, expect, it, vi } from "vitest";
import { handleUnauthorized } from "./http-error";
import {
  forgetSharedDeviceBrowser,
  markSharedDeviceBrowser,
} from "./shared-device";
import { beginSignOut, endSignOut } from "./sign-out";

function stubLocation(path: string) {
  const url = new URL(path, "http://localhost");
  const replace = vi.fn();
  vi.stubGlobal("location", {
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    replace,
  });
  return replace;
}

afterEach(() => {
  endSignOut();
  forgetSharedDeviceBrowser();
  vi.unstubAllGlobals();
});

describe("handleUnauthorized", () => {
  it("sends a signed-out visitor to sign-in with a way back", () => {
    const replace = stubLocation("/dashboard/settings?tab=a");
    handleUnauthorized();
    expect(replace).toHaveBeenCalledWith(
      "/auth/sign-in?redirect=%2Fdashboard%2Fsettings%3Ftab%3Da",
    );
  });

  it("does nothing on an auth page, so it never redirects to itself", () => {
    const replace = stubLocation("/auth/sign-in");
    handleUnauthorized();
    expect(replace).not.toHaveBeenCalled();
  });

  it("leaves the supplier portal on its own sign-in", () => {
    const replace = stubLocation("/supplier-portal/orders/o1");
    handleUnauthorized();
    const replaceOnHome = stubLocation("/supplier-portal");
    handleUnauthorized();
    expect(replace).not.toHaveBeenCalled();
    expect(replaceOnHome).not.toHaveBeenCalled();
  });

  it("stays quiet while a sign-out runs", () => {
    const replace = stubLocation("/dashboard");
    beginSignOut();
    handleUnauthorized();
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends a shared device to its lock screen, not to sign-in", () => {
    markSharedDeviceBrowser();
    const replace = stubLocation("/dashboard/workspace/w1/projects");
    handleUnauthorized();
    expect(replace).toHaveBeenCalledWith("/shared-device");
  });

  it("stays on the lock and setup screens, which expect 401s", () => {
    const replace = stubLocation("/shared-device");
    handleUnauthorized();
    const replaceOnSetup = stubLocation("/shared-device/setup");
    handleUnauthorized();
    expect(replace).not.toHaveBeenCalled();
    expect(replaceOnSetup).not.toHaveBeenCalled();
  });
});
