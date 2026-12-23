import { createFileRoute } from "@tanstack/react-router";
import ProjectCostsPage from "@/components/costing/project-costs-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/costing/project/$projectId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, projectId } = Route.useParams();
  return <ProjectCostsPage workspaceId={workspaceId} projectId={projectId} />;
}
