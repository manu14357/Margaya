import { useQuery } from "@tanstack/react-query";
import { Lock, MonitorSmartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { getSharedDeviceSession } from "@/fetchers/shared-device/shared-devices";
import { sharedDeviceKeys } from "@/hooks/queries/shared-device/use-shared-devices";
import { authClient } from "@/lib/auth-client";
import { HttpError } from "@/lib/http-error";
import { lockSharedDevice } from "@/lib/lock-shared-device";
import { idleRemainingMs, isSharedDeviceSession } from "@/lib/shared-device";

const ACTIVITY_EVENTS = [
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
] as const;
const TICK_MS = 1_000;
const HEARTBEAT_MS = 30_000;
const WARN_MS = 30_000;

/**
 * On a shared device: who is unlocked, a large "Switch person" button, and
 * the idle lock. The API ends idle sessions on its own too; this locks the
 * screen at the same time so the next person never sees the last one's work.
 */
export function SharedDeviceBar() {
  const { data: session } = authClient.useSession();
  if (!isSharedDeviceSession(session)) return null;
  return <UnlockedBar personName={session?.user?.name ?? ""} />;
}

function UnlockedBar({ personName }: { personName: string }) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: [...sharedDeviceKeys.all, "session"],
    queryFn: getSharedDeviceSession,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const idleMinutes = data?.idleMinutes ?? 2;
  const remaining = useIdleLock(idleMinutes);
  const [locking, setLocking] = useState(false);

  const lock = () => {
    if (locking) return;
    setLocking(true);
    void lockSharedDevice();
  };

  return (
    <div className="shrink-0 px-3 pt-3 print:hidden">
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary/30 bg-primary/6 px-3 py-2"
        data-slot="shared-device-bar"
      >
        <MonitorSmartphone
          aria-hidden
          className="size-5 shrink-0 text-primary"
        />
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-medium">{personName}</span>
          {data ? (
            <span className="text-muted-foreground">
              {" · "}
              {t("settings:sharedDeviceBar.on", { device: data.device.name })}
            </span>
          ) : null}
          {remaining <= WARN_MS ? (
            <span role="status" className="ms-2 text-warning-foreground">
              {t("settings:sharedDeviceBar.lockingSoon", {
                count: Math.max(1, Math.ceil(remaining / 1000)),
              })}
            </span>
          ) : null}
        </p>
        <Button
          className="h-11 min-w-36"
          loading={locking}
          onClick={lock}
          aria-label={t("settings:sharedDeviceBar.lockLabel")}
        >
          <Lock aria-hidden />
          {t("settings:sharedDeviceBar.lock")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Locks the device after `idleMinutes` without a touch, click or key, and
 * tells the API the device is in use while people work (each heartbeat
 * counts as use), so reading a long task doesn't lock it server-side.
 * Returns the milliseconds left.
 */
function useIdleLock(idleMinutes: number) {
  const lastActivity = useRef(Date.now());
  const lastBeat = useRef(Date.now());
  const [remaining, setRemaining] = useState(idleMinutes * 60_000);

  useEffect(() => {
    const touch = () => {
      lastActivity.current = Date.now();
    };
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, touch, { passive: true, capture: true });
    }
    let locked = false;
    const tick = window.setInterval(() => {
      const now = Date.now();
      const left = idleRemainingMs(lastActivity.current, now, idleMinutes);
      setRemaining(left);
      if (left <= 0 && !locked) {
        locked = true;
        void lockSharedDevice();
        return;
      }
      if (
        now - lastBeat.current >= HEARTBEAT_MS &&
        lastActivity.current > lastBeat.current
      ) {
        lastBeat.current = now;
        getSharedDeviceSession().catch((error: unknown) => {
          // The server ended the session (idle, revoked, turned off).
          if (
            !locked &&
            error instanceof HttpError &&
            (error.status === 401 || error.status === 404)
          ) {
            locked = true;
            void lockSharedDevice();
          }
        });
      }
    }, TICK_MS);
    return () => {
      window.clearInterval(tick);
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, touch, { capture: true });
      }
    };
  }, [idleMinutes]);

  return remaining;
}
