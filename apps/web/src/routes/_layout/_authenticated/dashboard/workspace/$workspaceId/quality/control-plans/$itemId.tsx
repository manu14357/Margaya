import { createFileRoute } from "@tanstack/react-router";
import ControlPlanPage from "@/components/quality/inspection/control-plan-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/control-plans/$itemId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, itemId } = Route.useParams();
  return <ControlPlanPage workspaceId={workspaceId} itemId={itemId} />;
}
