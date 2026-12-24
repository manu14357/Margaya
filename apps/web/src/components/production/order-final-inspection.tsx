import { Link } from "@tanstack/react-router";
import { ClipboardCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PropertyRow } from "@/components/maintenance/maintenance-common";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import {
  lotStatusVariant,
  OPEN_LOT_STATUSES,
  useInspectionLabels,
} from "@/components/quality/inspection/inspection-labels";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { useInspectionLots } from "@/hooks/queries/quality/use-inspection";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

type Props = {
  workspaceId: string;
  order: Pick<WorkOrder, "id" | "number" | "status">;
};

/** The order's final inspection lot: it opens when the order is completed. */
function useFinalLot({ workspaceId, order }: Props) {
  const quality = useWorkspaceApps(workspaceId).isEnabled("quality");
  const { canReadInspectionPlans } = useWorkspacePermission();
  const lots = useInspectionLots(
    workspaceId,
    { workOrderId: order.id, source: "final", status: "all" },
    quality &&
      canReadInspectionPlans() &&
      (order.status === "completed" || order.status === "closed"),
  );
  return (
    lots.data?.lots.find(
      (lot) => lot.workOrder?.id === order.id && lot.status !== "cancelled",
    ) ?? null
  );
}

/** "Final inspection" among the order's properties. */
export function FinalInspectionRow(props: Props) {
  const { t } = useTranslation();
  const labels = useInspectionLabels();
  const lot = useFinalLot(props);
  if (!lot) return null;
  return (
    <PropertyRow label={t("production:orders.finalInspection.label")}>
      <Link
        to="/dashboard/workspace/$workspaceId/quality/lots/$lotId"
        params={{ workspaceId: props.workspaceId, lotId: lot.id }}
        className={TEXT_LINK}
      >
        {lot.number}
      </Link>
      <Badge variant={lotStatusVariant(lot.status)}>
        {labels.lotStatus[lot.status]}
      </Badge>
    </PropertyRow>
  );
}

/** While it is open the goods wait, whether the order is closed or not. */
export function FinalInspectionNotice(props: Props) {
  const { t } = useTranslation();
  const lot = useFinalLot(props);
  if (!lot || !OPEN_LOT_STATUSES.includes(lot.status)) return null;
  return (
    <Alert variant="warning">
      <ClipboardCheck aria-hidden />
      <AlertTitle>
        {t("production:orders.finalInspection.openTitle")}
      </AlertTitle>
      <AlertDescription>
        {t("production:orders.finalInspection.openDescription", {
          lot: lot.number,
        })}
      </AlertDescription>
      <AlertAction>
        <Button
          size="xs"
          variant="outline"
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/quality/lots/$lotId"
              params={{ workspaceId: props.workspaceId, lotId: lot.id }}
            />
          }
        >
          {t("production:orders.finalInspection.open")}
        </Button>
      </AlertAction>
    </Alert>
  );
}
