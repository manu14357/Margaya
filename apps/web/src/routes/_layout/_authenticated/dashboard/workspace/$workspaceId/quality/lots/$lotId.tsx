import { createFileRoute } from "@tanstack/react-router";
import InspectionLotPage from "@/components/quality/inspection/lot-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/lots/$lotId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, lotId } = Route.useParams();
  return <InspectionLotPage workspaceId={workspaceId} lotId={lotId} />;
}
