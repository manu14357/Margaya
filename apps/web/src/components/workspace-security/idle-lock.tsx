import { useLocation, useNavigate } from "@tanstack/react-router";
import { LockKeyhole } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import useSignOut from "@/hooks/mutations/use-sign-out";
import useAccountSecurity from "@/hooks/queries/user/use-account-security";
import { useWorkspaceSecurity } from "@/hooks/queries/workspace-security/use-workspace-security";
import { authClient } from "@/lib/auth-client";
import {
  dropUnknownLock,
  idleDeadlinePassed,
  knownIdleMinutes,
  lockIdle,
  readIdleLock,
  rememberIdleMinutes,
  rememberSession,
  touchIdle,
  UNKNOWN_SESSION,
  unlockIdle,
  useIdleLock,
} from "@/lib/idle-lock";
import { refreshSession, signInWithPasskey } from "@/lib/passkeys";
import { isSharedDeviceSession } from "@/lib/shared-device";
import { isPasskeyCancel, passkeysSupported } from "@/lib/webauthn";

// The idle lock: after the workspace's minutes without input in any tab,
// every tab of this browser covers the app and asks for the password or a
// passkey. It hides the screen from passers-by; the session itself stays
// (the server's session lifetime still applies). Sign out is always there.
//
// Mounted once at the root, so it covers every page a signed-in person can
// open, not only the app shell. The workspace's minutes only start the lock.
// Once locked, only unlocking, signing out or a new sign-in opens it: not
// another address, another workspace, or a request that failed.

const ACTIVITY_EVENTS = [
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
  "mousemove",
] as const;
const WRITE_EVERY_MS = 5_000;
const CHECK_EVERY_MS = 10_000;

// Screens nobody sits at: a wallboard shows its own link's board, and shared
// devices have a lock screen of their own.
const OWN_SCREENS = /^\/(wallboard|shared-device)(\/|$)/;
const AUTH_PATH = /^\/auth(\/|$)/;
// "create" is the new-workspace form, not a workspace.
const WORKSPACE_PATH = /^\/dashboard\/workspace\/(?!create(?:\/|$))([^/]+)/;

export function IdleLock() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { data: auth, error, isPending } = authClient.useSession();
  const lockedSession = useIdleLock();
  const isGuest = Boolean(
    (auth?.user as { isAnonymous?: boolean | null } | undefined)?.isAnonymous,
  );
  // Without an answer about the session, offline copies still show: the lock
  // holds then too. A clear "signed out" has nothing to cover, and stays the
  // answer while the session is asked for again.
  const signedOut = useRef(false);
  if (!isPending) signedOut.current = !auth && !error;
  const nobody = !isPending && !auth && !error;
  const currentSession = auth?.session.id;
  useEffect(() => {
    if (currentSession) rememberSession(currentSession);
    else if (nobody) dropUnknownLock();
  }, [currentSession, nobody]);
  if (!auth && signedOut.current) return null;
  if (isGuest || isSharedDeviceSession(auth) || OWN_SCREENS.test(pathname)) {
    return null;
  }
  const sessionId = auth?.session.id ?? null;
  const locked =
    lockedSession !== null &&
    (sessionId === null ||
      lockedSession === UNKNOWN_SESSION ||
      lockedSession === sessionId);
  return (
    <>
      <IdleWatch
        sessionId={sessionId}
        signedInAt={auth ? new Date(auth.session.createdAt).getTime() : 0}
        workspaceId={
          // The sign-in pages show nothing of a workspace, and right after a
          // sign-out asking for one is refused.
          AUTH_PATH.test(pathname)
            ? null
            : (WORKSPACE_PATH.exec(pathname)?.[1] ??
              auth?.session.activeOrganizationId ??
              null)
        }
      />
      {locked ? <LockScreen user={auth?.user ?? null} /> : null}
    </>
  );
}

/** Starts the lock: watches input and the minutes of the workspace. */
function IdleWatch({
  sessionId,
  signedInAt,
  workspaceId,
}: {
  sessionId: string | null;
  signedInAt: number;
  workspaceId: string | null;
}) {
  const { data } = useWorkspaceSecurity(sessionId ? workspaceId : null);
  const answered = data?.idleLockMinutes;
  const lastWrite = useRef(0);

  // Before the first paint, with the minutes that applied when the browser
  // was last used: whatever page opens now, time that passed counts.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, at the start
  useLayoutEffect(() => {
    const minutes = knownIdleMinutes();
    if (
      minutes &&
      readIdleLock() === null &&
      idleDeadlinePassed(minutes, { signedInAt })
    ) {
      lockIdle(sessionId);
    }
  }, []);

  useLayoutEffect(() => {
    if (answered !== undefined) rememberIdleMinutes(answered);
    const minutes = answered === undefined ? knownIdleMinutes() : answered;
    const isLocked = () => {
      const lockedSession = readIdleLock();
      return (
        lockedSession !== null &&
        (sessionId === null ||
          lockedSession === UNKNOWN_SESSION ||
          lockedSession === sessionId)
      );
    };
    const check = () => {
      if (isLocked()) return true;
      if (!minutes || !idleDeadlinePassed(minutes, { signedInAt })) {
        return false;
      }
      lockIdle(sessionId);
      return true;
    };
    // Checked before every write: the first input after a laptop wakes or a
    // closed tab reopens must not wipe out the time that passed. Nor does it
    // count while the minutes aren't known at all yet.
    const touch = () => {
      const now = Date.now();
      if (now - lastWrite.current < WRITE_EVERY_MS) return;
      if (check() || minutes === undefined) return;
      lastWrite.current = now;
      touchIdle(now);
    };
    lastWrite.current = 0;
    touch();
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, touch, { passive: true });
    }
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    // A tab that slept (laptop lid) checks as soon as it is seen again.
    document.addEventListener("visibilitychange", check);
    return () => {
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, touch);
      }
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [answered, sessionId, signedInAt]);

  return null;
}

/**
 * Ends full screen: a board or wall shown that way sits above the lock,
 * whatever its stacking order. Also one that starts while locked.
 */
function useLeaveFullscreen() {
  useLayoutEffect(() => {
    const leave = () => {
      if (!document.fullscreenElement) return;
      void document.exitFullscreen().catch(() => undefined);
    };
    leave();
    document.addEventListener("fullscreenchange", leave);
    return () => document.removeEventListener("fullscreenchange", leave);
  }, []);
}

/**
 * Keeps everything behind the lock out of reach of the keyboard and of screen
 * readers: the app, dialogs that were open, and any that open meanwhile.
 * Keys stay in the lock, so no shortcut acts on the page behind it.
 */
function useCoverPage(lock: HTMLElement | null) {
  useLayoutEffect(() => {
    if (!lock) return;
    const covered = new Set<HTMLElement>();
    const cover = () => {
      for (const element of document.body.children) {
        if (!(element instanceof HTMLElement) || element === lock) continue;
        if (element.inert) continue;
        element.inert = true;
        covered.add(element);
      }
    };
    cover();
    const observer = new MutationObserver(cover);
    observer.observe(document.body, { childList: true });
    const keepKeys = (event: KeyboardEvent) => event.stopPropagation();
    window.addEventListener("keydown", keepKeys, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("keydown", keepKeys, true);
      for (const element of covered) element.inert = false;
    };
  }, [lock]);
}

function LockScreen({
  user,
}: {
  /** Null while the server didn't answer who is signed in. */
  user: { id: string; name: string; email: string } | null;
}) {
  const { t } = useTranslation();
  const signOut = useSignOut();
  const navigate = useNavigate();
  // People who sign in with a provider or a code by email have no password.
  // The field stays until the server says so.
  const hasPassword = useAccountSecurity().data?.hasPassword !== false;
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordId = useId();
  const titleId = useId();

  const [lock, setLock] = useState<HTMLElement | null>(null);
  useCoverPage(lock);
  useLeaveFullscreen();

  const withPassword = async () => {
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      const result = (await authClient.$fetch("/verify-password", {
        method: "POST",
        body: { password },
      })) as { error?: { status?: number } | null };
      if (result.error) {
        const status = result.error.status ?? 0;
        const wrong = status >= 400 && status < 500 && status !== 429;
        setError(
          wrong
            ? t("settings:signInSecurity.lock.wrongPassword")
            : t("settings:signInSecurity.lock.failed"),
        );
        return;
      }
      setPassword("");
      unlockIdle();
    } catch {
      setError(t("settings:signInSecurity.lock.failed"));
    } finally {
      setBusy(false);
    }
  };

  const withPasskey = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await authClient.getSession();
      const previous = session.data?.session;
      const signedIn = await signInWithPasskey();
      if (signedIn.id !== user?.id) {
        // Someone else's passkey: their own session now, from the start.
        window.location.assign("/dashboard");
        return;
      }
      // The passkey started a new session; the old one is no longer needed.
      if (previous) {
        // It starts in the person's first workspace: stay in this one.
        if (previous.activeOrganizationId) {
          await authClient.organization
            .setActive({ organizationId: previous.activeOrganizationId })
            .catch(() => null);
        }
        await authClient
          .revokeSession({ token: previous.token })
          .catch(() => null);
      }
      await refreshSession();
      unlockIdle();
    } catch (cause) {
      if (!isPasskeyCancel(cause)) {
        setError(
          hasPassword
            ? t("settings:signInSecurity.lock.passkeyFailed")
            : t("settings:signInSecurity.lock.passkeyFailedNoPassword"),
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const leave = async (comeBack: boolean) => {
    setError(null);
    const { pathname, search, hash } = window.location;
    try {
      // Opens only once the session has ended (useSignOut forgets the
      // lock); a sign-out that failed leaves it locked.
      await signOut.mutateAsync();
    } catch {
      setError(t("settings:signInSecurity.lock.failed"));
      return;
    }
    if (comeBack) {
      void navigate({
        to: "/auth/sign-in",
        search: { redirect: pathname + search + hash },
        replace: true,
      });
    }
  };

  return createPortal(
    <div
      ref={setLock}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-background p-4"
      data-slot="idle-lock"
    >
      <form
        className="w-full max-w-sm space-y-5 rounded-2xl border bg-card p-6 shadow-lg/5"
        onSubmit={(event) => {
          event.preventDefault();
          void withPassword();
        }}
      >
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <LockKeyhole className="size-5" aria-hidden />
          </div>
          <h1 id={titleId} className="font-semibold text-base">
            {t("settings:signInSecurity.lock.title")}
          </h1>
          <p className="text-muted-foreground text-sm">
            {user
              ? t(
                  hasPassword
                    ? "settings:signInSecurity.lock.description"
                    : "settings:signInSecurity.lock.descriptionNoPassword",
                  { name: user.name || user.email },
                )
              : t("settings:signInSecurity.lock.descriptionOffline")}
          </p>
          {user ? (
            <p className="break-all text-muted-foreground text-xs">
              {user.email}
            </p>
          ) : null}
        </div>
        {hasPassword ? (
          <div className="space-y-2">
            <Label htmlFor={passwordId}>{t("auth:forms.password")}</Label>
            <PasswordInput
              id={passwordId}
              value={password}
              autoComplete="current-password"
              autoFocus
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
        ) : null}
        {error ? (
          <p className="text-destructive text-xs" role="alert">
            {error}
          </p>
        ) : null}
        <div className="space-y-2">
          {hasPassword ? (
            <Button
              type="submit"
              className="w-full"
              loading={busy}
              disabled={!password}
            >
              {t("settings:signInSecurity.lock.unlock")}
            </Button>
          ) : null}
          {passkeysSupported() ? (
            <Button
              type="button"
              variant={hasPassword ? "outline" : "default"}
              className="w-full"
              disabled={busy || signOut.isPending}
              onClick={() => void withPasskey()}
            >
              {t("settings:signInSecurity.lock.usePasskey")}
            </Button>
          ) : null}
          {hasPassword ? null : (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={busy || signOut.isPending}
              onClick={() => void leave(true)}
            >
              {t("settings:signInSecurity.lock.signInAgain")}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            loading={signOut.isPending}
            onClick={() => void leave(false)}
          >
            {t("settings:signInSecurity.lock.signOut")}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
