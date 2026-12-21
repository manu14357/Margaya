import { createFileRoute } from "@tanstack/react-router";
import { LabelDesigner } from "@/components/printing/label-designer";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/printing/labels/$templateId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { templateId } = Route.useParams();
  const { workspace, canManagePrinting, isCheckingPermissions } =
    useWorkspacePermission();
  if (!workspace?.id || isCheckingPermissions) return null;
  return (
    <LabelDesigner
      workspaceId={workspace.id}
      templateId={templateId}
      canManage={canManagePrinting()}
    />
  );
}
