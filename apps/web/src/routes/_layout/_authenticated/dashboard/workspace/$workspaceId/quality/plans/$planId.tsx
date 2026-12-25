import { createFileRoute } from "@tanstack/react-router";
import InspectionPlanPage from "@/components/quality/inspection/plan-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/plans/$planId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, planId } = Route.useParams();
  return <InspectionPlanPage workspaceId={workspaceId} planId={planId} />;
}
