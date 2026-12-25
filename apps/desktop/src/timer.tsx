import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "./lib/i18n";
import { api } from "./lib/ipc";
import {
  onHidden,
  onShown,
  type RunningTimer,
  timerApi,
} from "./lib/search-api";
import "./timer.css";

/** The servers are asked this often while the window shows. */
export const TIMER_REFRESH_MS = 30_000;

/** Elapsed time as "0:24:05": hours, minutes and seconds. */
export function clock(startedAt: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  if (!Number.isFinite(seconds)) return "0:00:00";
  const two = (value: number) => String(value).padStart(2, "0");
  return `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

/**
 * A small window that stays on top with what the person's timer runs on. A
 * task's timer stops here; a work order's opens the floor screen, which asks
 * for the quantities.
 */
export function Timer() {
  const t = useT();
  const [timers, setTimers] = useState<RunningTimer[] | null>(null);
  const [signedIn, setSignedIn] = useState(true);
  const [failed, setFailed] = useState(false);
  const [stopping, setStopping] = useState<string | null>(null);
  const [stopFailed, setStopFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const loading = useRef(false);

  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const servers = await api.listServers();
      const any = servers.some((server) => server.signedIn);
      setSignedIn(any);
      const outcome = any
        ? await timerApi.list()
        : { timers: [], unavailable: [] };
      // A server that can't be reached keeps the clock it had.
      setTimers((current) => [
        ...outcome.timers,
        ...(current ?? []).filter(
          (timer) =>
            outcome.unavailable.includes(timer.serverLabel) &&
            outcome.timers.every((other) => other.id !== timer.id),
        ),
      ]);
      setFailed(outcome.unavailable.length > 0 && outcome.timers.length === 0);
      setNow(Date.now());
    } catch {
      setFailed(true);
    } finally {
      loading.current = false;
    }
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    const pause = () => {
      window.clearInterval(timer);
      timer = undefined;
    };
    const shown = () => {
      pause();
      timer = window.setInterval(() => void refresh(), TIMER_REFRESH_MS);
      setStopFailed(false);
      void refresh();
    };
    shown();
    const onFocus = () => void refresh();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") void timerApi.close();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKey);
    const unlistenShown = onShown("timer-shown", shown);
    const unlistenHidden = onHidden("timer-hidden", pause);
    return () => {
      pause();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onKey);
      void unlistenShown.then((stop) => stop());
      void unlistenHidden.then((stop) => stop());
    };
  }, [refresh]);

  const running = (timers?.length ?? 0) > 0;
  useEffect(() => {
    if (!running) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [running]);

  const stop = async (timer: RunningTimer) => {
    setStopping(timer.id);
    setStopFailed(false);
    try {
      await timerApi.stop(timer.serverId, timer.id);
      setTimers(
        (current) => current?.filter((item) => item.id !== timer.id) ?? null,
      );
      void refresh();
    } catch {
      setStopFailed(true);
    } finally {
      setStopping(null);
    }
  };

  const open = (timer: RunningTimer) =>
    void timerApi.open(timer.serverId, timer.path).catch(() => {});

  // Every part that isn't a button moves the window.
  const drag = { "data-tauri-drag-region": true };

  return (
    <main
      className={(timers?.length ?? 0) > 1 ? "timer several" : "timer"}
      {...drag}
    >
      <h1 className="sr-only">{t("timer.title")}</h1>
      <button
        type="button"
        className="timer-close"
        aria-label={t("timer.close")}
        title={t("timer.close")}
        onClick={() => void timerApi.close()}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
        </svg>
      </button>
      {timers && running ? (
        timers.map((timer) => (
          <div key={timer.id} className="timer-row" {...drag}>
            <div className="timer-text" {...drag}>
              <span className="timer-clock" role="timer" {...drag}>
                {clock(timer.startedAt, now)}
              </span>
              <button
                type="button"
                className="timer-title"
                title={timer.title}
                onClick={() => open(timer)}
              >
                {timer.title}
              </button>
              <span className="timer-meta" {...drag}>
                {[timer.number, timer.detail].filter(Boolean).join(" · ")}
              </span>
            </div>
            {timer.canStop ? (
              <button
                type="button"
                className="timer-button"
                aria-label={t("timer.stop")}
                title={t("timer.stop")}
                disabled={stopping !== null}
                onClick={() => void stop(timer)}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  aria-hidden="true"
                >
                  <rect
                    x="2"
                    y="2"
                    width="10"
                    height="10"
                    rx="2"
                    fill="currentColor"
                  />
                </svg>
              </button>
            ) : (
              <button
                type="button"
                className="timer-button open"
                aria-label={t("timer.onFloor")}
                title={t("timer.onFloor")}
                onClick={() => open(timer)}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M6 3h7v7M13 3 5 11" />
                </svg>
              </button>
            )}
          </div>
        ))
      ) : (
        <div className="timer-row" {...drag}>
          <div className="timer-text" role="status" {...drag}>
            {timers === null && !failed ? (
              <span className="timer-clock muted" {...drag}>
                0:00:00
              </span>
            ) : (
              <>
                <strong {...drag}>
                  {!signedIn
                    ? t("timer.noServers")
                    : failed
                      ? t("timer.failed")
                      : t("timer.none")}
                </strong>
                {signedIn ? (
                  failed ? null : (
                    <span className="timer-meta" {...drag}>
                      {t("timer.noneHint")}
                    </span>
                  )
                ) : (
                  <button
                    type="button"
                    className="link timer-link"
                    onClick={() => void api.openServerList().catch(() => {})}
                  >
                    {t("menu.servers")}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {stopFailed ? (
        <p className="timer-error" role="alert">
          {t("timer.stopFailed")}
        </p>
      ) : null}
    </main>
  );
}
