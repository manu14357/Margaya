import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_LOCK_KEYS, lockIdle } from "@/lib/idle-lock";

type Session = {
  data: {
    user: { id: string; name: string; email: string; isAnonymous?: boolean };
    session: {
      id: string;
      token: string;
      createdAt: Date;
      activeOrganizationId: string | null;
    };
  } | null;
  error: unknown;
  isPending: boolean;
};

const state = vi.hoisted(() => ({
  pathname: "/dashboard/workspace/w1",
  /** The workspace's answer; undefined while it loads or when it failed. */
  minutes: 5 as number | null | undefined,
  asked: [] as (string | null)[],
  session: null as unknown,
  passwordError: null as unknown,
  signOutFails: false,
  /** Undefined while it loads or when the server didn't answer. */
  hasPassword: true as boolean | undefined,
}));
const calls = vi.hoisted(() => ({
  navigate: vi.fn(),
  signInWithPasskey: vi.fn(),
  refreshSession: vi.fn(),
  setActive: vi.fn(),
  revokeSession: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", () => ({
  useLocation: ({ select }: { select: (value: unknown) => unknown }) =>
    select({ pathname: state.pathname }),
  useNavigate: () => calls.navigate,
}));
vi.mock("@/hooks/mutations/use-sign-out", () => ({
  default: () => ({
    mutateAsync: async () => {
      if (state.signOutFails) throw new Error("off");
    },
    isPending: false,
  }),
}));
vi.mock("@/hooks/queries/user/use-account-security", () => ({
  default: () => ({
    data:
      state.hasPassword === undefined
        ? undefined
        : { hasPassword: state.hasPassword },
  }),
}));
vi.mock("@/lib/webauthn", () => ({
  passkeysSupported: () => true,
  isPasskeyCancel: () => false,
}));
vi.mock("@/hooks/queries/workspace-security/use-workspace-security", () => ({
  useWorkspaceSecurity: (workspaceId: string | null) => {
    state.asked.push(workspaceId);
    return {
      data:
        state.minutes === undefined
          ? undefined
          : { idleLockMinutes: state.minutes },
    };
  },
}));
vi.mock("@/lib/passkeys", () => ({
  signInWithPasskey: calls.signInWithPasskey,
  refreshSession: calls.refreshSession,
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => state.session,
    $fetch: async () => ({ error: state.passwordError }),
    getSession: async () => state.session,
    revokeSession: calls.revokeSession,
    organization: { setActive: calls.setActive },
  },
}));

const { IdleLock } = await import("./idle-lock");

const TITLE = "settings:signInSecurity.lock.title";
const locked = () => screen.queryByText(TITLE) !== null;
const lastActive = (minutesAgo: number) =>
  localStorage.setItem(
    IDLE_LOCK_KEYS.lastActive,
    String(Date.now() - minutesAgo * 60_000),
  );
const knownMinutes = (minutes: number) =>
  localStorage.setItem(IDLE_LOCK_KEYS.minutes, String(minutes));

function signedIn(id = "s1", createdAt = new Date(0)): Session {
  return {
    data: {
      user: { id: "u1", name: "Ann", email: "ann@x.test" },
      session: {
        id,
        token: "t1",
        createdAt,
        activeOrganizationId: "active-workspace",
      },
    },
    error: null,
    isPending: false,
  };
}

beforeEach(() => {
  localStorage.clear();
  state.pathname = "/dashboard/workspace/w1";
  state.minutes = 5;
  state.asked = [];
  state.session = signedIn();
  state.passwordError = null;
  state.signOutFails = false;
  state.hasPassword = true;
  for (const call of Object.values(calls)) call.mockReset();
  calls.setActive.mockResolvedValue({});
  calls.revokeSession.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(document, "exitFullscreen");
  vi.restoreAllMocks();
});

describe("starting the lock", () => {
  it("locks when the app reopens after the minutes passed", () => {
    lastActive(6);
    render(<IdleLock />);
    expect(locked()).toBe(true);
  });

  it("stays open after a new sign-in, and when the lock is off", () => {
    lastActive(600);
    state.session = signedIn("s1", new Date());
    const { unmount } = render(<IdleLock />);
    expect(locked()).toBe(false);
    unmount();

    lastActive(600);
    state.session = signedIn();
    localStorage.removeItem(IDLE_LOCK_KEYS.minutes);
    state.minutes = null;
    render(<IdleLock />);
    expect(locked()).toBe(false);
  });

  it("locks on the first input after the computer slept", () => {
    render(<IdleLock />);
    expect(locked()).toBe(false);
    // Timers stood still, so only the clock moved.
    const later = Date.now() + 6 * 60_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    fireEvent.mouseMove(window);
    expect(locked()).toBe(true);
  });

  it("locks before the workspace's answer, with the minutes that last applied", () => {
    knownMinutes(5);
    lastActive(6);
    state.minutes = undefined;
    render(<IdleLock />);
    expect(locked()).toBe(true);
  });

  it("locks also when another address names a workspace without a lock", () => {
    knownMinutes(5);
    lastActive(6);
    state.pathname = "/dashboard/workspace/w2";
    state.minutes = null;
    render(<IdleLock />);
    expect(locked()).toBe(true);
  });

  it("keeps the time that passed while no minutes are known", () => {
    lastActive(6);
    state.minutes = undefined;
    const before = localStorage.getItem(IDLE_LOCK_KEYS.lastActive);
    const { rerender } = render(<IdleLock />);
    fireEvent.mouseMove(window);
    expect(localStorage.getItem(IDLE_LOCK_KEYS.lastActive)).toBe(before);
    state.minutes = 5;
    rerender(<IdleLock />);
    expect(locked()).toBe(true);
  });

  it("asks for the workspace of the address, else the active one", () => {
    const { unmount } = render(<IdleLock />);
    expect(state.asked.at(-1)).toBe("w1");
    unmount();
    state.pathname = "/mcp/authorize";
    render(<IdleLock />);
    expect(state.asked.at(-1)).toBe("active-workspace");
  });
});

describe("a locked browser", () => {
  beforeEach(() => lockIdle("s1"));

  it.each([
    "/mcp/authorize",
    "/device",
    "/desktop/authorize",
    "/invitations",
    "/invitation/accept/i1",
    "/dashboard/settings/account/security",
  ])("stays locked at %s, whatever the workspace says", (pathname) => {
    state.pathname = pathname;
    state.minutes = null;
    render(<IdleLock />);
    expect(locked()).toBe(true);
  });

  it("stays locked when requests fail, and while they load", () => {
    state.minutes = undefined;
    const view = render(<IdleLock />);
    expect(locked()).toBe(true);
    state.session = { data: null, error: new Error("off"), isPending: false };
    view.rerender(<IdleLock />);
    expect(locked()).toBe(true);
    state.session = { data: null, error: null, isPending: true };
    view.rerender(<IdleLock />);
    expect(locked()).toBe(true);
  });

  it("covers nothing once signed out, and doesn't follow a new sign-in", () => {
    state.session = { data: null, error: null, isPending: false };
    const view = render(<IdleLock />);
    expect(locked()).toBe(false);
    state.session = signedIn("s2", new Date());
    view.rerender(<IdleLock />);
    expect(locked()).toBe(false);
  });

  it("leaves wallboards and shared devices to their own screens", () => {
    state.pathname = "/wallboard/token";
    const view = render(<IdleLock />);
    expect(locked()).toBe(false);
    state.pathname = "/shared-device";
    view.rerender(<IdleLock />);
    expect(locked()).toBe(false);
  });

  it("keeps the page and its open dialogs out of reach", async () => {
    const dialog = document.createElement("div");
    document.body.append(dialog);
    const shortcut = vi.fn();
    document.addEventListener("keydown", shortcut);
    const view = render(<IdleLock />);
    expect(dialog.inert).toBe(true);
    const later = document.createElement("div");
    document.body.append(later);
    await waitFor(() => expect(later.inert).toBe(true));
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    expect(shortcut).not.toHaveBeenCalled();
    view.unmount();
    expect(dialog.inert).toBe(false);
    document.removeEventListener("keydown", shortcut);
    dialog.remove();
    later.remove();
  });

  it("stays locked on a wrong password, and when the server can't be asked", async () => {
    render(<IdleLock />);
    const unlock = () =>
      fireEvent.click(
        screen.getByRole("button", {
          name: "settings:signInSecurity.lock.unlock",
        }),
      );
    fireEvent.change(screen.getByLabelText("auth:forms.password"), {
      target: { value: "pw" },
    });
    state.passwordError = { status: 400 };
    unlock();
    expect(await screen.findByRole("alert")).toHaveTextContent("wrongPassword");
    state.passwordError = { status: 0 };
    unlock();
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("lock.failed"),
    );
    expect(locked()).toBe(true);
    state.passwordError = null;
    unlock();
    await waitFor(() => expect(locked()).toBe(false));
  });

  it("asks no password of someone who has none, and brings them back", async () => {
    state.hasPassword = false;
    window.history.replaceState(null, "", "/dashboard/workspace/w1?tab=open");
    render(<IdleLock />);
    expect(screen.queryByLabelText("auth:forms.password")).toBeNull();
    expect(
      screen.getByText("settings:signInSecurity.lock.descriptionNoPassword"),
    ).toBeInTheDocument();
    const again = () =>
      fireEvent.click(
        screen.getByRole("button", {
          name: "settings:signInSecurity.lock.signInAgain",
        }),
      );
    state.signOutFails = true;
    again();
    expect(await screen.findByRole("alert")).toHaveTextContent("lock.failed");
    expect(calls.navigate).not.toHaveBeenCalled();
    expect(locked()).toBe(true);
    state.signOutFails = false;
    again();
    await waitFor(() =>
      expect(calls.navigate).toHaveBeenCalledWith({
        to: "/auth/sign-in",
        search: { redirect: "/dashboard/workspace/w1?tab=open" },
        replace: true,
      }),
    );
  });

  it("keeps the password field while the account isn't known", () => {
    state.hasPassword = undefined;
    render(<IdleLock />);
    expect(screen.getByLabelText("auth:forms.password")).toBeInTheDocument();
  });

  it("opens with a passkey only once the new session is in, in the same workspace", async () => {
    calls.signInWithPasskey.mockResolvedValue({ id: "u1" });
    let arrive = () => {};
    calls.refreshSession.mockReturnValue(
      new Promise<void>((resolve) => {
        arrive = resolve;
      }),
    );
    render(<IdleLock />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "settings:signInSecurity.lock.usePasskey",
      }),
    );
    await waitFor(() => expect(calls.refreshSession).toHaveBeenCalled());
    expect(calls.setActive).toHaveBeenCalledWith({
      organizationId: "active-workspace",
    });
    expect(calls.revokeSession).toHaveBeenCalledWith({ token: "t1" });
    expect(locked()).toBe(true);
    arrive();
    await waitFor(() => expect(locked()).toBe(false));
  });

  it("ends full screen, also one that starts while locked", () => {
    const exit = vi.fn(async () => undefined);
    const show = (element: Element | null) =>
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: element,
      });
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exit,
    });
    show(document.body);
    const view = render(<IdleLock />);
    expect(exit).toHaveBeenCalledTimes(1);
    show(null);
    fireEvent(document, new Event("fullscreenchange"));
    expect(exit).toHaveBeenCalledTimes(1);
    show(document.body);
    fireEvent(document, new Event("fullscreenchange"));
    expect(exit).toHaveBeenCalledTimes(2);
    view.unmount();
    fireEvent(document, new Event("fullscreenchange"));
    expect(exit).toHaveBeenCalledTimes(2);
  });

  it("doesn't carry a lock from before the server answered to a new sign-in", async () => {
    localStorage.clear();
    lockIdle(null);
    state.session = { data: null, error: new Error("off"), isPending: false };
    const view = render(<IdleLock />);
    expect(locked()).toBe(true);
    state.session = { data: null, error: null, isPending: false };
    view.rerender(<IdleLock />);
    expect(locked()).toBe(false);
    state.session = signedIn("s2", new Date());
    view.rerender(<IdleLock />);
    await waitFor(() => expect(locked()).toBe(false));
    expect(localStorage.getItem(IDLE_LOCK_KEYS.locked)).toBeNull();
  });

  it("stays locked when signing out failed", async () => {
    state.signOutFails = true;
    render(<IdleLock />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "settings:signInSecurity.lock.signOut",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("lock.failed");
    expect(locked()).toBe(true);
    expect(localStorage.getItem(IDLE_LOCK_KEYS.locked)).toBe("s1");
  });
});
