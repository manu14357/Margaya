import { Link } from "@tanstack/react-router";
import { ChevronRight, Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useClock } from "@/hooks/queries/people/use-attendance";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { clockText } from "./hours-ui";

/** On the floor page: whether you are clocked in, and the way to the clock. */
export function ClockLink({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { canReadPeople } = useWorkspacePermission();
  const on = useWorkspaceApps(workspaceId).isEnabled("people");
  const { data: clock } = useClock(workspaceId, on && canReadPeople());
  if (!clock?.enabled) return null;
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/people/clock"
      params={{ workspaceId }}
      className="flex min-h-14 items-center gap-3 rounded-lg border border-border bg-card px-4 py-2 text-base outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Clock aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        {clock.open
          ? clock.open.forgotten
            ? t("people:clock.forgot.title")
            : t("people:clock.inSince", {
                time: clockText(clock.open.clockIn, clock.timeZone),
              })
          : t("people:clock.notIn")}
      </span>
      <span className="shrink-0 font-medium text-sm">
        {clock.open ? t("people:clock.clockOut") : t("people:clock.clockIn")}
      </span>
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
      />
    </Link>
  );
}
