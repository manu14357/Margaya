import { createFileRoute } from "@tanstack/react-router";
import DrawingPage from "@/components/drawing/drawing-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/drawings/$drawingId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, drawingId } = Route.useParams();
  return <DrawingPage workspaceId={workspaceId} drawingId={drawingId} />;
}
