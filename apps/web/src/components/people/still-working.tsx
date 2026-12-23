import { Square } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useEndShift } from "@/hooks/mutations/production/use-floor-mutations";
import { useMyWork } from "@/hooks/queries/production/use-floor";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

/** Somebody who left with work timers on: hours keep counting until they stop. */
export function StillWorking({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { canReportWorkOrders } = useWorkspacePermission();
  const on =
    useWorkspaceApps(workspaceId).isEnabled("production") &&
    canReportWorkOrders();
  const running = useMyWork(workspaceId, on).data?.running.length ?? 0;
  const endShift = useEndShift(workspaceId);
  const [stopped, setStopped] = useState(false);
  if (!on || running === 0 || stopped) return null;
  return (
    <Alert variant="warning">
      <AlertTitle>
        {t("people:clock.timers.title", { count: running })}
      </AlertTitle>
      <AlertDescription>
        {t("people:clock.timers.description")}
      </AlertDescription>
      <AlertAction>
        <Button
          variant="outline"
          className="pointer-coarse:min-h-11"
          loading={endShift.isPending}
          onClick={() =>
            endShift.mutate(t("people:clock.timers.stop"), {
              onSuccess: () => setStopped(true),
              onError: (caught) =>
                toast.error(errorText(caught, t("people:clock.failed"))),
            })
          }
        >
          <Square aria-hidden />
          {t("people:clock.timers.stop")}
        </Button>
      </AlertAction>
    </Alert>
  );
}
