import { createFileRoute } from "@tanstack/react-router";
import GaugeStudyPage from "@/components/quality/gauge-study-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/gauges/$gaugeId_/studies/$studyId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, gaugeId, studyId } = Route.useParams();
  return (
    <GaugeStudyPage
      workspaceId={workspaceId}
      gaugeId={gaugeId}
      studyId={studyId}
    />
  );
}
