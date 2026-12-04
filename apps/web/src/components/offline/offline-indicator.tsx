import { AlertTriangle, CloudOff, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useOfflineTasks } from "@/lib/offline-tasks/runtime";
import { OutboxPanel } from "./outbox-panel";

/**
 * The global offline indicator, under the page's banners: shown while the
 * server can't be reached or while changes wait in the outbox, with a
 * count and a button to the outbox panel. Hidden when all is in sync, so it
 * stays out of the way of routine work.
 */
export function OfflineIndicator() {
  const { t } = useTranslation();
  const { enabled, online, items, needsSignIn } = useOfflineTasks();
  const [open, setOpen] = useState(false);

  const waiting = items.filter((item) => item.state === "waiting").length;
  const syncing = items.filter((item) => item.state === "syncing").length;
  const attention = items.filter((item) => item.state === "attention").length;
  const unsynced = waiting + syncing + attention;

  if (!enabled || (online && unsynced === 0)) {
    // The panel stays mounted while open, so the last "Synced" rows show.
    return open ? <OutboxPanel open={open} onOpenChange={setOpen} /> : null;
  }

  let icon = <CloudOff aria-hidden className="size-5 shrink-0" />;
  let title = online
    ? t("offline:indicator.online")
    : navigator.onLine
      ? t("offline:indicator.unreachable")
      : t("offline:indicator.offline");
  let hint = online ? null : t("offline:indicator.offlineHint");
  if (online && attention > 0) {
    icon = <AlertTriangle aria-hidden className="size-5 shrink-0" />;
    title = t("offline:indicator.attention", { count: attention });
    hint = null;
  } else if (online && syncing > 0) {
    icon = (
      <Loader2
        aria-hidden
        className="size-5 shrink-0 motion-safe:animate-spin"
      />
    );
    title = t("offline:indicator.syncing", { count: unsynced });
  } else if (online && waiting > 0) {
    icon = <RefreshCw aria-hidden className="size-5 shrink-0" />;
    title = t("offline:indicator.waiting", { count: waiting });
  }
  if (needsSignIn) hint = t("offline:indicator.signIn");

  return (
    <div className="shrink-0 px-3 pt-3 print:hidden">
      <div
        role="status"
        aria-live="polite"
        data-slot="offline-indicator"
        className={cn(
          // One line on phones: there the hint is for screen readers only,
          // and the panel holds the details.
          "flex items-center gap-x-2 gap-y-2 rounded-lg border px-3 py-1.5 sm:flex-wrap sm:gap-x-3 sm:py-2",
          attention > 0
            ? "border-warning/40 bg-warning/8"
            : "border-border bg-muted/60",
        )}
      >
        {icon}
        <p className="min-w-0 flex-1 text-sm max-sm:truncate">
          <span className="font-medium">{title}</span>
          {hint && (
            <span className="text-muted-foreground max-sm:sr-only">
              {" "}
              · {hint}
            </span>
          )}
        </p>
        {unsynced > 0 && (
          <Badge
            variant={attention > 0 ? "warning" : "secondary"}
            aria-label={t("offline:indicator.count", { count: unsynced })}
          >
            {unsynced}
          </Badge>
        )}
        <Button
          variant="outline"
          className="h-11 shrink-0 px-3 sm:min-w-32"
          onClick={() => setOpen(true)}
        >
          {t("offline:indicator.open")}
        </Button>
      </div>
      <OutboxPanel open={open} onOpenChange={setOpen} />
    </div>
  );
}
