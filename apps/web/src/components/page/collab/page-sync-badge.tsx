import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { CollabStatus } from "./use-page-collaboration";

export const SAVED_BADGE_MS = 2000;

export type SyncBadgeState =
  | "none"
  | "saved"
  | "synced"
  | "syncing"
  | "notSaved"
  | "offline"
  | "cantConnect";

/** Which badge a connection state shows (§1.13). */
export function syncBadgeState({
  status,
  hasSynced,
  saveError,
  cantConnect,
  recentlySaved,
  pendingOffline = false,
  recentlySynced = false,
}: {
  status: CollabStatus;
  /** Synced, or showing the device's copy of the document. */
  hasSynced: boolean;
  saveError: boolean;
  cantConnect: boolean;
  recentlySaved: boolean;
  /** Edits made offline that the server hasn't received yet. */
  pendingOffline?: boolean;
  /** Offline edits finished syncing a moment ago. */
  recentlySynced?: boolean;
}): SyncBadgeState {
  if (cantConnect) return "cantConnect";
  if (!hasSynced) return "none";
  if (status === "disconnected") return "offline";
  if (pendingOffline) return status === "connected" ? "syncing" : "offline";
  if (status !== "connected") return "offline";
  if (saveError) return "notSaved";
  if (recentlySynced) return "synced";
  return recentlySaved ? "saved" : "none";
}

type PageSyncBadgeProps = {
  status: CollabStatus;
  hasSynced: boolean;
  saveError: boolean;
  /** The stored copy shows, a room-full or protocol close, or 5 failures. */
  cantConnect: boolean;
  lastSavedAt: number | null;
  onRetry: () => void;
  /** Edits made offline that the server hasn't received yet. */
  pendingOffline?: boolean;
  /** Offline edits are kept on this device (IndexedDB) until they sync. */
  storedOnDevice?: boolean;
  /** When offline edits last finished syncing. */
  offlineSyncedAt?: number | null;
};

/**
 * The header's connection badge: Saved, Synced, Syncing, Not saved yet,
 * Offline, or Retry.
 */
export default function PageSyncBadge({
  status,
  hasSynced,
  saveError,
  cantConnect,
  lastSavedAt,
  onRetry,
  pendingOffline = false,
  storedOnDevice = false,
  offlineSyncedAt = null,
}: PageSyncBadgeProps) {
  const { t } = useTranslation();
  const [recentlySaved, setRecentlySaved] = useState(false);
  const [recentlySynced, setRecentlySynced] = useState(false);

  useEffect(() => {
    if (!lastSavedAt) return;
    setRecentlySaved(true);
    const timer = setTimeout(() => setRecentlySaved(false), SAVED_BADGE_MS);
    return () => clearTimeout(timer);
  }, [lastSavedAt]);

  useEffect(() => {
    if (!offlineSyncedAt) return;
    setRecentlySynced(true);
    const timer = setTimeout(() => setRecentlySynced(false), SAVED_BADGE_MS);
    return () => clearTimeout(timer);
  }, [offlineSyncedAt]);

  const state = syncBadgeState({
    status,
    hasSynced,
    saveError,
    cantConnect,
    recentlySaved,
    pendingOffline,
    recentlySynced,
  });

  let offlineHint = t("pages:sync.offlineHint");
  if (pendingOffline) {
    offlineHint = storedOnDevice
      ? t("pages:sync.offlinePendingSavedHint")
      : t("pages:sync.offlinePendingHint");
  }

  return (
    <span role="status" aria-live="polite" className="inline-flex">
      {state === "saved" && (
        <span className="px-1 text-muted-foreground text-xs">
          {t("pages:sync.saved")}
        </span>
      )}
      {state === "synced" && (
        <span className="px-1 text-muted-foreground text-xs">
          {t("pages:sync.synced")}
        </span>
      )}
      {state === "syncing" && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger render={<Badge variant="info" />}>
              {t("pages:sync.syncing")}
            </TooltipTrigger>
            <TooltipContent>{t("pages:sync.syncingHint")}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {(state === "notSaved" || state === "offline") && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger render={<Badge variant="warning" />}>
              {state === "notSaved"
                ? t("pages:sync.notSaved")
                : t("pages:sync.offline")}
            </TooltipTrigger>
            <TooltipContent>
              {state === "notSaved"
                ? t("pages:sync.notSavedHint")
                : offlineHint}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {state === "cantConnect" && (
        <span className="inline-flex items-center gap-1">
          <Badge variant="error">{t("pages:sync.cantConnect")}</Badge>
          <Button variant="ghost" size="xs" onClick={onRetry}>
            {t("pages:sync.retry")}
          </Button>
        </span>
      )}
    </span>
  );
}
