import { createFileRoute } from "@tanstack/react-router";
import GaugeDetailPage from "@/components/quality/gauge-detail-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/gauges/$gaugeId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, gaugeId } = Route.useParams();
  return <GaugeDetailPage workspaceId={workspaceId} registerItemId={gaugeId} />;
}
