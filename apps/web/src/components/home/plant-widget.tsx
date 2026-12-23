import { Factory } from "lucide-react";
import { useTranslation } from "react-i18next";
import usePlantSummary from "@/hooks/queries/home/use-plant-summary";
import { useWorkspaceKind } from "@/hooks/use-workspace-kind";
import { hasPlantTiles, PlantDashboard } from "./plant-dashboard";
import WidgetSection from "./widget-section";

/**
 * The "Plant" Home widget of a workspace for both projects and the plant.
 * A manufacturing workspace has the dashboard at the top of Home instead,
 * and a projects workspace never shows it. Nothing renders while no plant
 * app the person may read is on.
 */
export default function PlantWidget({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { kind, isLoading } = useWorkspaceKind();
  const shown = !isLoading && kind === "both";
  const query = usePlantSummary({ workspaceId, enabled: shown });
  if (!shown) return null;
  if (query.data && !hasPlantTiles(query.data)) return null;
  return (
    <WidgetSection
      title={t("home:plant.widgetTitle")}
      icon={Factory}
      tone="var(--area-production)"
    >
      <PlantDashboard workspaceId={workspaceId} />
    </WidgetSection>
  );
}
