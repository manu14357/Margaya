import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import ChecklistSettings from "@/components/inspection/checklist-settings";
import ProjectFeatureGate from "@/components/project/project-feature-gate";
import { SettingsPage } from "@/components/settings-layout";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/projects/$projectId/inspections",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { t } = useTranslation();
  const { projectId } = Route.useParams();
  const { data: workspace } = useActiveWorkspace();
  const workspaceId = workspace?.id ?? "";

  return (
    <SettingsPage
      title={t("inspections:settings.title")}
      documentTitle={t("inspections:settings.pageTitle")}
      description={t("inspections:settings.subtitle")}
    >
      <ProjectFeatureGate
        projectId={projectId}
        workspaceId={workspaceId}
        feature="inspections"
      >
        <ChecklistSettings projectId={projectId} workspaceId={workspaceId} />
      </ProjectFeatureGate>
    </SettingsPage>
  );
}
