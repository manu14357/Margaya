import { createFileRoute } from "@tanstack/react-router";
import InspectionRunScreen from "@/components/inspection/inspection-run-screen";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/project/$projectId/inspections/$runId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, projectId, runId } = Route.useParams();
  return (
    <InspectionRunScreen
      workspaceId={workspaceId}
      projectId={projectId}
      runId={runId}
    />
  );
}
