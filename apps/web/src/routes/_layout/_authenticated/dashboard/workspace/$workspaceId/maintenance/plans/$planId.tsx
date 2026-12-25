import { createFileRoute } from "@tanstack/react-router";
import PlanDetailPage from "@/components/maintenance/plan-detail-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/maintenance/plans/$planId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, planId } = Route.useParams();
  return <PlanDetailPage workspaceId={workspaceId} planId={planId} />;
}
