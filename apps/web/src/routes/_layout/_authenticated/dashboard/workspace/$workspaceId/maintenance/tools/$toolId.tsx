import { createFileRoute } from "@tanstack/react-router";
import ToolDetailPage from "@/components/maintenance/tool-detail-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/maintenance/tools/$toolId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, toolId } = Route.useParams();
  return <ToolDetailPage workspaceId={workspaceId} toolId={toolId} />;
}
