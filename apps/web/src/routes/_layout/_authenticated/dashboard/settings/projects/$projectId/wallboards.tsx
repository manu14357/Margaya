import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  SettingsPage,
  SettingsReadOnlyNotice,
} from "@/components/settings-layout";
import WallboardSettings from "@/components/wallboard/wallboard-settings";
import useGetProject from "@/hooks/queries/project/use-get-project";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

// A project's wallboards: read-only rotating screens for a wall TV.
export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/projects/$projectId/wallboards",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { t } = useTranslation();
  const { projectId } = Route.useParams();
  const { data: workspace } = useActiveWorkspace();
  const workspaceId = workspace?.id ?? "";
  const { data: project } = useGetProject({ id: projectId, workspaceId });
  const { canManageWallboards, isCheckingPermissions } =
    useWorkspacePermission();
  const pageTitle = t("wallboard:settings.title");

  return (
    <SettingsPage
      title={pageTitle}
      documentTitle={
        project?.name ? `${pageTitle} · ${project.name}` : pageTitle
      }
      description={t("wallboard:settings.subtitle")}
    >
      {isCheckingPermissions ? null : canManageWallboards() ? (
        <WallboardSettings projectId={projectId} workspaceId={workspaceId} />
      ) : (
        <SettingsReadOnlyNotice>
          {t("wallboard:settings.noPermission")}
        </SettingsReadOnlyNotice>
      )}
    </SettingsPage>
  );
}
