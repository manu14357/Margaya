import { createFileRoute } from "@tanstack/react-router";
import InspectionsScreen from "@/components/inspection/inspections-screen";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/project/$projectId/inspections/",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, projectId } = Route.useParams();
  return <InspectionsScreen workspaceId={workspaceId} projectId={projectId} />;
}
