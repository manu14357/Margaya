import { createFileRoute } from "@tanstack/react-router";
import { LearnPage } from "@/components/training/learn-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/training/learn/$assignmentId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, assignmentId } = Route.useParams();
  return <LearnPage workspaceId={workspaceId} assignmentId={assignmentId} />;
}
