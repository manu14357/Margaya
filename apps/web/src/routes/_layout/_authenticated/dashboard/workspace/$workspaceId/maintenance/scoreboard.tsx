import { createFileRoute } from "@tanstack/react-router";
import ScoreboardPage from "@/components/maintenance/scoreboard-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/maintenance/scoreboard",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  return <ScoreboardPage workspaceId={workspaceId} />;
}
