import { type FormEvent, useState } from "react";
import { errorMessage } from "../lib/errors";
import { useT } from "../lib/i18n";
import { api, type ServerStatus, type ServerView } from "../lib/ipc";
import { formatAccelerator, type Platform } from "../lib/shortcuts";
import { FilesMenu, type MenuItem } from "./files-menu";
import { statusText, statusTone, useServerStatus } from "./status-dot";

/** Ctrl/Cmd + 1 to 9 opens a server by its place in the list. */
export const MAX_NUMBERED = 9;

type Props = {
  servers: ServerView[];
  platform: Platform;
  onChanged: () => void;
  onSignIn: (server: ServerView) => void;
};

export function ServerList({ servers, platform, onChanged, onSignIn }: Props) {
  const t = useT();
  const status = useServerStatus(servers.map((server) => server.id));
  return (
    <ul className="server-list" aria-label={t("servers.heading")}>
      {servers.map((server, index) => (
        <ServerRow
          key={server.id}
          server={server}
          status={status[server.id]}
          keys={
            index < MAX_NUMBERED && servers.length > 1
              ? formatAccelerator(
                  `CommandOrControl+Digit${index + 1}`,
                  platform,
                )
              : null
          }
          onChanged={onChanged}
          onSignIn={onSignIn}
        />
      ))}
    </ul>
  );
}

function ServerRow({
  server,
  status,
  keys,
  onChanged,
  onSignIn,
}: {
  server: ServerView;
  status: ServerStatus | undefined;
  keys: string | null;
  onChanged: () => void;
  onSignIn: (server: ServerView) => void;
}) {
  const t = useT();
  const [renaming, setRenaming] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [label, setLabel] = useState(server.label);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [error, setError] = useState<unknown>(null);

  const run = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
      onChanged();
    } catch (caught) {
      setError(caught);
    }
  };

  const onRename = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api.renameServer(server.id, label.trim() || server.label);
      setRenaming(false);
    });
  };

  const menuItems: MenuItem[] = [
    {
      id: "rename",
      label: t("servers.rename"),
      onSelect: () => {
        setLabel(server.label);
        setRenaming(true);
      },
    },
    ...(server.signedIn
      ? [
          {
            id: "sign-out",
            label: t("servers.signOut"),
            onSelect: () => void run(() => api.signOut(server.id)),
          },
        ]
      : []),
    {
      id: "remove",
      label: t("servers.remove"),
      onSelect: () => setConfirmRemove(true),
    },
  ];

  // The version it answers with now, else the one from when it was added.
  const version = status?.serverVersion ?? server.serverVersion;
  const tone = statusTone(status);
  const state = statusText(t, status);

  if (renaming) {
    return (
      <li className="server">
        <form className="row" onSubmit={onRename}>
          <label className="field grow">
            <span>{t("servers.nameLabel")}</span>
            <input
              ref={(input) => input?.focus()}
              type="text"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setRenaming(false);
              }}
            />
          </label>
          <button
            type="button"
            className="button"
            onClick={() => setRenaming(false)}
          >
            {t("servers.cancel")}
          </button>
          <button type="submit" className="button primary">
            {t("servers.save")}
          </button>
        </form>
        {error ? (
          <p className="message error" role="alert">
            {errorMessage(t, error)}
          </p>
        ) : null}
      </li>
    );
  }

  return (
    <li className="server">
      <div className="server-main">
        <span className="server-avatar" aria-hidden="true">
          {server.label.trim().slice(0, 1).toUpperCase()}
          <span className={`status-dot is-${tone}`} title={state} />
        </span>
        <div className="server-text">
          <span className="server-name-line">
            <span className="server-name" title={server.label}>
              {server.label}
            </span>
            {server.unread > 0 ? (
              <span className="pill accent">
                {t("servers.unread", { count: server.unread })}
              </span>
            ) : null}
          </span>
          <span className="server-url" title={server.webUrl}>
            {server.webUrl.replace(/^https:\/\//, "")}
          </span>
          <span className="server-meta">
            <span className={tone === "online" ? undefined : `tone-${tone}`}>
              {state}
            </span>
            {version ? (
              <span>{t("servers.versionShort", { version })}</span>
            ) : null}
            {server.signedIn ? null : <span>{t("servers.signedOut")}</span>}
            {server.insecure ? (
              <span className="tone-warning">{t("servers.insecure")}</span>
            ) : null}
          </span>
        </div>
        <div className="server-actions">
          {server.signedIn ? null : (
            <button
              type="button"
              className="button"
              onClick={() => onSignIn(server)}
            >
              {t("servers.signIn")}
            </button>
          )}
          <button
            type="button"
            className="button primary"
            aria-label={`${t("servers.open")}: ${server.label}`}
            title={keys ?? undefined}
            onClick={() => void run(() => api.openServer(server.id))}
          >
            {t("servers.open")}
            {keys ? <kbd className="button-keys">{keys}</kbd> : null}
          </button>
          <button
            type="button"
            className="button ghost icon"
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            aria-label={t("servers.more", { name: server.label })}
            title={t("servers.more", { name: server.label })}
            // The open menu closes on pointerdown: a second click must not
            // open it again.
            onPointerDown={(event) => {
              if (menu) event.preventDefault();
            }}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              setMenu(menu ? null : { x: box.right - 200, y: box.bottom + 4 });
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M3.5 8h.01M8 8h.01M12.5 8h.01"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </div>
      {menu ? (
        <FilesMenu
          x={menu.x}
          y={menu.y}
          label={t("servers.more", { name: server.label })}
          items={menuItems}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {confirmRemove ? (
        <div className="confirm" role="alert">
          <p>{t("servers.removeConfirm", { name: server.label })}</p>
          <div className="row end">
            <button
              type="button"
              className="button"
              onClick={() => setConfirmRemove(false)}
            >
              {t("servers.cancel")}
            </button>
            <button
              ref={(button) => button?.focus()}
              type="button"
              className="button danger"
              onClick={() => void run(() => api.removeServer(server.id))}
            >
              {t("servers.remove")}
            </button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p className="message error" role="alert">
          {errorMessage(t, error)}
        </p>
      ) : null}
    </li>
  );
}
