import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("./auth-client", () => ({ authClient: { signOut: m.signOut } }));
vi.mock("./offline-tasks/runtime", () => ({
  clearOfflineTasks: () => Promise.resolve(),
}));

const PENDING = "margaya:shared-device-locking";
const replace = vi.fn();

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  window.localStorage.clear();
  vi.stubGlobal("location", { replace });
});
afterEach(() => vi.unstubAllGlobals());

it("shows the lock screen once the session is over", async () => {
  m.signOut.mockResolvedValue({ data: { success: true }, error: null });
  const { isLockWaiting, lockSharedDevice } = await import(
    "./lock-shared-device"
  );
  await lockSharedDevice();
  expect(replace).toHaveBeenCalledWith("/shared-device");
  expect(isLockWaiting()).toBe(false);
  expect(window.localStorage.getItem(PENDING)).toBeNull();
});

it("stays covered without a connection and ends the session when it is back", async () => {
  m.signOut.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  m.signOut.mockResolvedValue({ data: { success: true }, error: null });
  const { isLockWaiting, lockSharedDevice } = await import(
    "./lock-shared-device"
  );
  const locked = lockSharedDevice();
  await vi.waitFor(() => expect(isLockWaiting()).toBe(true));
  expect(window.localStorage.getItem(PENDING)).toBe("1");
  expect(replace).not.toHaveBeenCalled();
  // Pressing again starts no second one.
  void lockSharedDevice();
  window.dispatchEvent(new Event("online"));
  await locked;
  expect(m.signOut).toHaveBeenCalledTimes(2);
  expect(replace).toHaveBeenCalledTimes(1);
  expect(window.localStorage.getItem(PENDING)).toBeNull();
});

it("still has to lock after a reload, until somebody unlocks", async () => {
  window.localStorage.setItem(PENDING, "1");
  const { clearPendingLock, isLockWaiting } = await import(
    "./lock-shared-device"
  );
  expect(isLockWaiting()).toBe(true);
  clearPendingLock();
  expect(isLockWaiting()).toBe(false);
  expect(window.localStorage.getItem(PENDING)).toBeNull();
});

it.each([400, 403, 404, 409, 429, 500])(
  "keeps the cover and tries again after a %i",
  async (status) => {
    m.signOut.mockResolvedValueOnce({ data: null, error: { status } });
    m.signOut.mockResolvedValue({ data: { success: true }, error: null });
    const { isLockWaiting, lockSharedDevice } = await import(
      "./lock-shared-device"
    );
    const locked = lockSharedDevice();
    await vi.waitFor(() => expect(isLockWaiting()).toBe(true));
    expect(replace).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("online"));
    await locked;
    expect(replace).toHaveBeenCalledTimes(1);
  },
);

it("takes a session the server no longer knows as ended", async () => {
  m.signOut.mockResolvedValue({ data: null, error: { status: 401 } });
  const { lockSharedDevice } = await import("./lock-shared-device");
  await lockSharedDevice();
  expect(replace).toHaveBeenCalledWith("/shared-device");
});
