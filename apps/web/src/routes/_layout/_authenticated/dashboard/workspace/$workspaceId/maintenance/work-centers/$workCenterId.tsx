import { createFileRoute } from "@tanstack/react-router";
import WorkCenterDetailPage from "@/components/maintenance/work-center-detail-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/maintenance/work-centers/$workCenterId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, workCenterId } = Route.useParams();
  return (
    <WorkCenterDetailPage
      workspaceId={workspaceId}
      workCenterId={workCenterId}
    />
  );
}
