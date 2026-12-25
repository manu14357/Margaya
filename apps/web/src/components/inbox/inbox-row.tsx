import { AlarmClock } from "lucide-react";
import type { KeyboardEvent, MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/cn";
import { formatRelativeTime } from "@/lib/format";
import { getInitials } from "@/lib/get-initials";
import { isUnread } from "@/lib/inbox-cache";
import { getNotificationKind } from "@/lib/notification-kind";
import {
  getNotificationActorName,
  getNotificationDetail,
  getNotificationPreview,
  getNotificationVerb,
  isSystemNotification,
} from "@/lib/notification-text";
import { formatSnoozeTarget } from "@/lib/snooze-presets";
import type { InboxNotification, InboxView } from "@/types/notification";
import InboxRowActions, { type InboxActionHandler } from "./inbox-row-actions";

function LeadingVisual({
  notification,
  actorName,
}: {
  notification: InboxNotification;
  actorName: string | null;
}) {
  const kind = getNotificationKind(notification.type);
  const KindIcon = kind.icon;
  if (actorName) {
    return (
      <span className="relative size-7 shrink-0">
        <Avatar className="size-7">
          <AvatarImage
            src={notification.actor?.image ?? ""}
            alt={actorName ?? ""}
          />
          <AvatarFallback className="bg-muted font-medium text-[10px]">
            {getInitials(actorName)}
          </AvatarFallback>
        </Avatar>
        <span
          aria-hidden
          className="-right-1 -bottom-1 absolute flex size-4 items-center justify-center rounded-full bg-card ring-2 ring-card"
          style={{ color: kind.color }}
          data-kind={notification.type}
        >
          <KindIcon className="size-3" strokeWidth={2.25} />
        </span>
      </span>
    );
  }
  return (
    <span
      className="flex size-7 shrink-0 items-center justify-center rounded-full"
      style={{
        backgroundColor: `color-mix(in srgb, ${kind.color} 14%, var(--card))`,
        color: kind.color,
      }}
      data-kind={notification.type}
    >
      <KindIcon className="size-3.5" />
    </span>
  );
}

type InboxRowProps = {
  notification: InboxNotification;
  view: InboxView;
  selected: boolean;
  onSelect: (
    notification: InboxNotification,
    event: MouseEvent | KeyboardEvent,
  ) => void;
  onAction: InboxActionHandler;
};

/**
 * One notification: who did what on which task. Its actions appear on hover
 * or focus; a touch screen has no hover, so there they take their own line.
 */
export default function InboxRow({
  notification,
  view,
  selected,
  onSelect,
  onAction,
}: InboxRowProps) {
  const { t } = useTranslation();
  const unread = isUnread(notification);
  const system = isSystemNotification(notification);
  const actorName = system ? null : getNotificationActorName(notification);
  const verb = getNotificationVerb(notification, t);
  const preview = getNotificationPreview(notification);
  const task = notification.task;
  const actorLabel = actorName ?? t("notifications:inbox.someone");
  // Without a task, the second line says what the first doesn't: an agent's
  // answer, a workspace notice's text. Never the title again.
  const detail = task
    ? null
    : getNotificationDetail(
        notification,
        t,
        system ? verb : `${actorLabel} ${verb}`,
      );

  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={0}
      data-notification-id={notification.id}
      onClick={(event) => onSelect(notification, event)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(notification, event);
        }
      }}
      className={cn(
        "group relative flex cursor-pointer gap-3 border-border/60 border-b px-3 py-2.5 outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:flex-wrap pointer-coarse:gap-y-1",
        selected && "bg-accent/60 hover:bg-accent/60",
      )}
    >
      {unread && (
        <span
          aria-hidden="true"
          className="-translate-y-1/2 absolute top-1/2 left-1 size-1.5 rounded-full bg-info"
        />
      )}
      {/* A workspace notice has no name in its sentence, but shows the face
          of whoever caused it. */}
      <LeadingVisual
        notification={notification}
        actorName={getNotificationActorName(notification)}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          {/* A long name gives way first, so what happened stays in view. */}
          <p className="flex min-w-0 flex-1 gap-1 text-sm">
            {!system && (
              <span
                className={cn(
                  "min-w-0 max-w-1/2 shrink-0 truncate",
                  unread
                    ? "font-medium text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {actorLabel}{" "}
              </span>
            )}
            <span
              className={cn(
                "min-w-0 truncate text-muted-foreground",
                system && unread && "font-medium text-foreground",
              )}
            >
              {verb}
            </span>
          </p>
          {view === "snoozed" && notification.snoozedUntil ? (
            <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
              <AlarmClock className="size-3" />
              {t("notifications:inbox.snooze.until", {
                date: formatSnoozeTarget(notification.snoozedUntil),
              })}
            </span>
          ) : (
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {formatRelativeTime(notification.sortAt)}
            </span>
          )}
        </div>
        {task ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 font-mono text-muted-foreground text-xs">
              {task.key}
            </span>
            <span className="truncate text-sm">{task.title}</span>
          </div>
        ) : detail ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm">{detail}</span>
          </div>
        ) : null}
        {preview && (
          <p className="line-clamp-1 text-muted-foreground text-xs wrap-anywhere">
            {preview}
          </p>
        )}
      </div>
      <InboxRowActions
        notification={notification}
        onAction={onAction}
        className="absolute top-1.5 right-2 rounded-md bg-card px-0.5 opacity-0 shadow-xs transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:static pointer-coarse:w-full pointer-coarse:justify-end pointer-coarse:gap-4 pointer-coarse:bg-transparent pointer-coarse:opacity-100 pointer-coarse:shadow-none"
      />
    </div>
  );
}
