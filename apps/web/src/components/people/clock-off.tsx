import { Link } from "@tanstack/react-router";
import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

/** Clocking is switched off; who may switch it on gets the way there. */
export function ClockOff({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const onDevice = useSharedDeviceMode();
  const { canUpdatePeople } = useWorkspacePermission();
  return (
    <EmptyState
      icon={<Clock aria-hidden />}
      title={t("people:clock.off.title")}
      description={t("people:clock.off.description")}
      action={
        canUpdatePeople() && !onDevice ? (
          <Button
            variant="outline"
            render={
              <Link
                to="/dashboard/workspace/$workspaceId/people"
                params={{ workspaceId }}
                search={{ tab: "settings" }}
              />
            }
          >
            {t("people:clock.off.action")}
          </Button>
        ) : undefined
      }
    />
  );
}
