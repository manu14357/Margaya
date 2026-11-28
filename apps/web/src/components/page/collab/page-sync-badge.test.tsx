import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PageSyncBadge, {
  SAVED_BADGE_MS,
  syncBadgeState,
} from "./page-sync-badge";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const base = {
  status: "connected" as const,
  hasSynced: true,
  saveError: false,
  cantConnect: false,
  recentlySaved: false,
};

describe("syncBadgeState", () => {
  it("shows offline, then syncing, then synced for offline edits", () => {
    expect(
      syncBadgeState({ ...base, status: "disconnected", pendingOffline: true }),
    ).toBe("offline");
    expect(
      syncBadgeState({ ...base, status: "connecting", pendingOffline: true }),
    ).toBe("offline");
    expect(syncBadgeState({ ...base, pendingOffline: true })).toBe("syncing");
    expect(syncBadgeState({ ...base, recentlySynced: true })).toBe("synced");
    expect(syncBadgeState(base)).toBe("none");
  });

  it("keeps can't connect and not-saved first", () => {
    expect(
      syncBadgeState({ ...base, cantConnect: true, pendingOffline: true }),
    ).toBe("cantConnect");
    expect(
      syncBadgeState({ ...base, saveError: true, recentlySynced: true }),
    ).toBe("notSaved");
    expect(syncBadgeState({ ...base, hasSynced: false })).toBe("none");
  });
});

describe("PageSyncBadge", () => {
  const props = {
    status: "connected" as const,
    hasSynced: true,
    saveError: false,
    cantConnect: false,
    lastSavedAt: null,
    onRetry: () => {},
  };

  it("says Syncing while offline edits go up, then Synced for a moment", () => {
    vi.useFakeTimers();
    const { rerender } = render(<PageSyncBadge {...props} pendingOffline />);
    expect(screen.getByText("pages:sync.syncing")).toBeTruthy();
    rerender(<PageSyncBadge {...props} offlineSyncedAt={1} />);
    expect(screen.getByText("pages:sync.synced")).toBeTruthy();
    act(() => vi.advanceTimersByTime(SAVED_BADGE_MS));
    expect(screen.queryByText("pages:sync.synced")).toBeNull();
  });

  it("says Offline while disconnected", () => {
    render(
      <PageSyncBadge
        {...props}
        status="disconnected"
        pendingOffline
        storedOnDevice
      />,
    );
    expect(screen.getByText("pages:sync.offline")).toBeTruthy();
  });
});
