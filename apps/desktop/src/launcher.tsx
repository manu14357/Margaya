import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { AddServer } from "./components/add-server";
import { QuickActions } from "./components/quick-actions";
import { MAX_NUMBERED, ServerList } from "./components/server-list";
import { SettingsPanel } from "./components/settings-panel";
import { ShortcutSettings } from "./components/shortcut-settings";
import { ShortcutSheet } from "./components/shortcut-sheet";
import { SignInPanel } from "./components/sign-in-panel";
import { WhatsNew } from "./components/whats-new";
import { errorMessage } from "./lib/errors";
import { useT } from "./lib/i18n";
import { api, events, type ServerView, type ShortcutView } from "./lib/ipc";
import { currentPlatform } from "./lib/shortcuts";

const TABS = [
  { id: "servers", label: "servers.heading" },
  { id: "settings", label: "settings.heading" },
  { id: "shortcuts", label: "settings.shortcutsHeading" },
] as const;
/** How long "Signed in to…" and "… is in your list now" stay. */
export const NOTICE_MS = 8000;
type Tab = (typeof TABS)[number]["id"];

export function Launcher() {
  const t = useT();
  const platform = currentPlatform();
  const [tab, setTab] = useState<Tab>("servers");
  const [servers, setServers] = useState<ServerView[] | null>(null);
  const [shortcuts, setShortcuts] = useState<ShortcutView[]>([]);
  const [signingIn, setSigningIn] = useState<ServerView | null>(null);
  const [linkPrompt, setLinkPrompt] = useState<string | null>(null);
  const [checkUrl, setCheckUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const serversRef = useRef<ServerView[]>([]);

  const refresh = useCallback(() => {
    api
      .listServers()
      .then((list) => {
        serversRef.current = list;
        setServers(list);
      })
      .catch((caught) => {
        setServers((current) => current ?? []);
        setError(caught);
      });
  }, []);

  useEffect(() => {
    refresh();
    // A deep link that arrived before this window was ready.
    api
      .takeLauncherPrompt()
      .then((url) => url && setLinkPrompt(url))
      .catch(() => {});
    const subscriptions = [
      events.serversChanged(refresh),
      events.deepLinkAddServer((url) => {
        setTab("servers");
        setLinkPrompt(url);
      }),
      // The tray's "Settings…".
      events.showSettings(() => setTab("settings")),
      events.signInFinished((result) => {
        setSigningIn((current) =>
          current?.id === result.serverId ? null : current,
        );
        if (result.ok) {
          const server = serversRef.current.find(
            (item) => item.id === result.serverId,
          );
          setError(null);
          setNotice(server ? t("signIn.done", { name: server.label }) : null);
        } else {
          setError({ kind: result.errorKind ?? "signInFailed", message: "" });
        }
        refresh();
      }),
    ];
    return () => {
      for (const subscription of subscriptions)
        void subscription.then((stop) => stop());
    };
  }, [refresh, t]);

  // Good news steps aside on its own.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // The shortcuts beside the quick actions; they may change on their own tab.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when a tab is left.
  useEffect(() => {
    api
      .getShortcuts()
      .then((list) => setShortcuts(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, [tab]);

  // Ctrl/Cmd + 1 to 9: that server's window.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const modifier = platform === "macos" ? event.metaKey : event.ctrlKey;
      if (!modifier || event.altKey || event.shiftKey) return;
      const place = Number(/^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1]);
      const server =
        place <= MAX_NUMBERED ? serversRef.current[place - 1] : undefined;
      if (!server) return;
      event.preventDefault();
      setError(null);
      api.openServer(server.id).then(refresh).catch(setError);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [platform, refresh]);

  const onTabKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = TABS.findIndex((item) => item.id === tab);
    const next = TABS[(index + step + TABS.length) % TABS.length];
    if (!next) return;
    setTab(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };

  const first = servers !== null && servers.length === 0;

  return (
    <main className="launcher">
      <header className="launcher-top">
        <div className="brand">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <h1>Margaya</h1>
        </div>
        <QuickActions
          shortcuts={shortcuts}
          platform={platform}
          onError={setError}
        />
      </header>

      <div
        className="tabs"
        role="tablist"
        aria-label="Margaya"
        onKeyDown={onTabKey}
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            id={`tab-${item.id}`}
            type="button"
            role="tab"
            className="tab"
            aria-selected={tab === item.id}
            aria-controls="launcher-panel"
            tabIndex={tab === item.id ? 0 : -1}
            onClick={() => setTab(item.id)}
          >
            {t(item.label)}
          </button>
        ))}
      </div>

      <div
        id="launcher-panel"
        key={tab}
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        className="tab-panel"
      >
        {error ? (
          <p className="message error" role="alert">
            {errorMessage(t, error)}
          </p>
        ) : null}
        {/* Settings has a button that shows it again. */}
        {tab === "shortcuts" ? null : <WhatsNew />}

        {tab === "servers" ? (
          <>
            {linkPrompt ? (
              <section
                className="card"
                role="alertdialog"
                aria-labelledby="link-prompt-title"
              >
                <h2 id="link-prompt-title">{t("deepLink.addTitle")}</h2>
                <p>{t("deepLink.addBody", { url: linkPrompt })}</p>
                <div className="row end">
                  <button
                    type="button"
                    className="button"
                    onClick={() => setLinkPrompt(null)}
                  >
                    {t("deepLink.ignore")}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => {
                      setCheckUrl(linkPrompt);
                      setLinkPrompt(null);
                    }}
                  >
                    {t("deepLink.check")}
                  </button>
                </div>
              </section>
            ) : null}

            {signingIn ? (
              <SignInPanel
                server={signingIn}
                onClose={() => setSigningIn(null)}
              />
            ) : null}

            {notice ? (
              <p className="message success" role="status">
                {notice}
              </p>
            ) : null}

            {first ? (
              <section className="welcome">
                <img src="./logo.svg" alt="" width={56} height={56} />
                <h2>{t("welcome.title")}</h2>
                <p className="muted">{t("welcome.body")}</p>
              </section>
            ) : servers ? (
              <ServerList
                servers={servers}
                platform={platform}
                onChanged={refresh}
                onSignIn={(server) => {
                  setNotice(null);
                  setSigningIn(server);
                }}
              />
            ) : null}

            {servers ? (
              <AddServer
                key={checkUrl ?? "add"}
                initialUrl={checkUrl}
                first={first}
                onAdded={(server) => {
                  setCheckUrl(null);
                  if (server?.label)
                    setNotice(t("add.added", { name: server.label }));
                  refresh();
                }}
              />
            ) : null}
          </>
        ) : null}
        {tab === "settings" ? <SettingsPanel /> : null}
        {tab === "shortcuts" ? (
          <>
            <ShortcutSettings platform={platform} />
            <ShortcutSheet platform={platform} />
          </>
        ) : null}
      </div>
    </main>
  );
}
