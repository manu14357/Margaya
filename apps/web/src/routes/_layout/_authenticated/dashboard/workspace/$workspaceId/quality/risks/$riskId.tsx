import { createFileRoute } from "@tanstack/react-router";
import RiskPage from "@/components/quality/risks/risk-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/risks/$riskId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, riskId } = Route.useParams();
  return <RiskPage workspaceId={workspaceId} riskId={riskId} />;
}
