import { useEffect, useState } from "react";
import { errorMessage } from "../lib/errors";
import type { Translate } from "../lib/i18n";
import { api, type ServerStatus } from "../lib/ipc";

/** Servers are asked again this often while the server list shows. */
export const STATUS_EVERY_MS = 60_000;

/**
 * Whether each server answers now, by id. Undefined while the first answer is
 * on its way; an older core has no such command and keeps it that way.
 */
export function useServerStatus(ids: string[]) {
  const [status, setStatus] = useState<Record<string, ServerStatus>>({});
  const key = ids.join(",");
  useEffect(() => {
    let active = true;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      for (const id of key.split(",").filter(Boolean)) {
        api
          .serverStatus(id)
          .then((next) => {
            if (active && next) {
              setStatus((current) => ({ ...current, [id]: next }));
            }
          })
          .catch(() => {});
      }
    };
    check();
    const timer = window.setInterval(check, STATUS_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [key]);
  return status;
}

/** One line about a server: online, can't be reached, or why it can't be used. */
export function statusText(t: Translate, status: ServerStatus | undefined) {
  if (!status) return t("servers.checking");
  if (!status.online) return t("servers.offline");
  return status.errorKind
    ? errorMessage(t, { kind: status.errorKind, message: "" })
    : t("servers.online");
}

export function statusTone(status: ServerStatus | undefined) {
  if (!status) return "checking";
  if (!status.online) return "offline";
  return status.errorKind ? "warning" : "online";
}
