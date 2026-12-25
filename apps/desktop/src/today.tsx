import { useCallback, useEffect, useRef, useState } from "react";
import { ItemIcon } from "./components/item-icon";
import { SignedOut } from "./components/signed-out";
import { useT } from "./lib/i18n";
import { api, events } from "./lib/ipc";
import {
  onHidden,
  onShown,
  type TodayOutcome,
  type TodayTask,
  todayApi,
  type WorkItem,
} from "./lib/search-api";
import "./today.css";

/** The list refreshes this often while the window is open. */
export const TODAY_REFRESH_MS = 5 * 60 * 1000;

/** The search icons, for the same kinds of record. */
const WORK_ICONS: Record<WorkItem["kind"], string> = {
  operation: "production",
  serviceJob: "service",
  maintenanceOrder: "maintenance",
};

function taskKey(task: TodayTask) {
  return `${task.serverId}/${task.id}`;
}

/** A short due date in the page's locale. */
function dueLabel(dueDate: string | null): string | null {
  if (!dueDate) return null;
  // "2026-12-22" is that calendar day, not midnight in London.
  const date = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? `${dueDate}T00:00:00` : dueDate,
  );
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

export function Today() {
  const t = useT();
  /** The labels of the signed-in servers. */
  const [labels, setLabels] = useState<string[] | null>(null);
  const signedIn = labels?.length ?? null;
  const [outcome, setOutcome] = useState<TodayOutcome | null>(null);
  const [work, setWork] = useState<WorkItem[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<
    "completeFailed" | "openFailed" | null
  >(null);
  const loadingRef = useRef(false);

  const refresh = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const servers = await api.listServers();
      const names = servers
        .filter((server) => server.signedIn)
        .map((server) => server.label);
      setLabels(names);
      if (names.length === 0) {
        setOutcome({ tasks: [], unavailable: [] });
        setWork([]);
        return;
      }
      // Servers without these modules answer with nothing.
      todayApi
        .work()
        .then((result) => setWork(result?.items ?? []))
        .catch(() => {});
      setOutcome(await todayApi.tasks());
      setDone(new Set());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // The timer runs only while the window shows; showing it again
    // refreshes once and starts the timer over.
    let timer: number | undefined;
    const start = () => {
      if (timer === undefined) {
        timer = window.setInterval(() => void refresh(), TODAY_REFRESH_MS);
      }
    };
    const pause = () => {
      window.clearInterval(timer);
      timer = undefined;
    };
    const shown = () => {
      pause();
      start();
      void refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") pause();
      else shown();
    };
    void refresh();
    if (document.visibilityState !== "hidden") start();
    const onFocus = () => void refresh();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") void todayApi.close();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisibility);
    const unlistenShown = onShown("today-refresh", shown);
    const unlistenHidden = onHidden("today-hidden", pause);
    // A sign-in, or a session that ended.
    const unlistenServers = events.serversChanged(() => {
      if (timer !== undefined) void refresh();
    });
    return () => {
      pause();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisibility);
      void unlistenShown.then((stop) => stop());
      void unlistenHidden.then((stop) => stop());
      void unlistenServers.then((stop) => stop());
    };
  }, [refresh]);

  const complete = async (task: TodayTask) => {
    const key = taskKey(task);
    setMessage(null);
    setDone((current) => new Set(current).add(key));
    try {
      await todayApi.complete(task.serverId, task.id, task.projectId);
      setOutcome((current) =>
        current
          ? {
              ...current,
              tasks: current.tasks.filter((item) => taskKey(item) !== key),
            }
          : current,
      );
    } catch {
      setMessage("completeFailed");
    } finally {
      setDone((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  };

  const open = (task: { serverId: string; path: string }) => {
    setMessage(null);
    todayApi
      .open(task.serverId, task.path)
      .catch(() => setMessage("openFailed"));
  };

  const multipleServers = (signedIn ?? 0) > 1;
  const tasks = outcome?.tasks ?? [];
  const overdue = tasks.filter((task) => task.overdue);
  const dueToday = tasks.filter((task) => !task.overdue);
  // A job whose own task is listed above isn't listed twice.
  const listed = new Set(tasks.map(taskKey));
  const ownWork = work.filter(
    (item) => !item.taskId || !listed.has(`${item.serverId}/${item.taskId}`),
  );
  const workspaceOf = (item: {
    workspaceName: string;
    serverLabel: string;
  }) => {
    if (!multipleServers) return item.workspaceName;
    return item.workspaceName === item.serverLabel
      ? item.serverLabel
      : t("search.group", {
          workspace: item.workspaceName,
          server: item.serverLabel,
        });
  };
  // With one workspace its name on every line says nothing.
  const severalPlaces =
    new Set(
      [...tasks, ...ownWork].map(
        (item) => `${item.serverId}/${item.workspaceId}`,
      ),
    ).size > 1;

  const renderTask = (task: TodayTask) => {
    const key = taskKey(task);
    const pending = done.has(key);
    const due = task.overdue ? dueLabel(task.dueDate) : null;
    const where = [
      task.projectName,
      severalPlaces || !task.projectName ? workspaceOf(task) : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <li key={key} className="today-task">
        <input
          type="checkbox"
          className="today-check"
          checked={pending}
          disabled={pending}
          aria-label={t("today.markDone", { title: task.title })}
          onChange={() => void complete(task)}
        />
        <div className="today-text">
          <button
            type="button"
            className="today-title"
            title={task.title}
            onClick={() => open(task)}
          >
            {task.title}
          </button>
          <span className="today-meta">
            {due ? <span className="today-due">{due}</span> : null}
            {task.key ? <span className="today-key">{task.key}</span> : null}
            {where}
          </span>
        </div>
      </li>
    );
  };

  const renderWork = (item: WorkItem) => {
    const due = dueLabel(item.dueDate);
    return (
      <li
        key={`${item.serverId}/${item.kind}/${item.id}`}
        className="today-task"
      >
        <ItemIcon kind={WORK_ICONS[item.kind]} />
        <div className="today-text">
          <button
            type="button"
            className="today-title"
            title={item.title}
            onClick={() => open(item)}
          >
            {item.title}
          </button>
          <span className="today-meta">
            {due ? (
              <span className={item.late ? "today-due" : "today-day"}>
                {due}
              </span>
            ) : null}
            <span className="today-key">{item.number}</span>
            {[item.detail, item.place, severalPlaces ? workspaceOf(item) : null]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
        {item.runningSince ? (
          <span className="today-state running">{t("today.running")}</span>
        ) : item.late ? (
          <span className="today-state late">{t("today.late")}</span>
        ) : null}
      </li>
    );
  };

  let status: string | null = null;
  if (failed && outcome === null) status = t("today.failed");
  const waiting = signedIn !== 0 && outcome === null && !failed;
  // "Nothing is due" needs at least one server that said so.
  const clear =
    outcome !== null &&
    tasks.length === 0 &&
    (labels ?? []).some((label) => !outcome.unavailable.includes(label));

  return (
    <main className="today" aria-busy={loading}>
      <header className="today-header">
        <div>
          <h1>{t("today.title")}</h1>
          <p className="today-date">
            {new Intl.DateTimeFormat(
              document.documentElement.lang || undefined,
              {
                weekday: "long",
                month: "long",
                day: "numeric",
              },
            ).format(new Date())}
          </p>
        </div>
        <button
          type="button"
          className="button ghost icon today-refresh"
          aria-label={t("today.refresh")}
          title={t("today.refresh")}
          disabled={loading}
          onClick={() => void refresh()}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={loading ? "spinning" : undefined}
          >
            <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5" />
          </svg>
        </button>
      </header>
      {message ? (
        <p className="message error today-message" role="alert">
          {message === "completeFailed"
            ? t("today.completeFailed")
            : t("today.openFailed")}
        </p>
      ) : null}
      {failed && outcome !== null ? (
        <p className="message warning today-message" role="status">
          {t("today.failed")}
        </p>
      ) : null}
      {outcome && outcome.unavailable.length > 0 ? (
        <p className="message warning today-message" role="status">
          {t("today.unavailable", { servers: outcome.unavailable.join(", ") })}
        </p>
      ) : null}
      {signedIn === 0 ? <SignedOut text={t("today.noServers")} /> : null}
      {status ? (
        <p className="today-status" role="status">
          {status}
        </p>
      ) : null}
      {waiting ? (
        <div role="status" className="skeletons">
          <span className="sr-only">{t("today.loading")}</span>
          {[0, 1, 2].map((row) => (
            <span key={row} className="skeleton" />
          ))}
        </div>
      ) : null}
      {clear ? (
        <div
          className={ownWork.length > 0 ? "today-clear small" : "today-clear"}
          role="status"
        >
          <svg
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="m8 12.5 2.8 2.7L16 9.5" />
          </svg>
          <p>{t("today.empty")}</p>
          {ownWork.length > 0 ? null : (
            <p className="settings-hint">{t("today.emptyHint")}</p>
          )}
        </div>
      ) : null}
      {overdue.length > 0 ? (
        <section className="today-section" aria-labelledby="today-overdue">
          <h2 id="today-overdue" className="today-section-title overdue">
            {t("today.overdue")}
            <span className="today-count">{overdue.length}</span>
          </h2>
          <ul className="today-list">{overdue.map(renderTask)}</ul>
        </section>
      ) : null}
      {dueToday.length > 0 ? (
        <section className="today-section" aria-labelledby="today-due">
          <h2 id="today-due" className="today-section-title">
            {t("today.dueToday")}
            <span className="today-count">{dueToday.length}</span>
          </h2>
          <ul className="today-list">{dueToday.map(renderTask)}</ul>
        </section>
      ) : null}
      {ownWork.length > 0 ? (
        <section className="today-section" aria-labelledby="today-work">
          <h2 id="today-work" className="today-section-title">
            {t("today.work")}
            <span className="today-count">{ownWork.length}</span>
          </h2>
          <ul className="today-list">{ownWork.map(renderWork)}</ul>
        </section>
      ) : null}
    </main>
  );
}
