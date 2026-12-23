import { createFileRoute } from "@tanstack/react-router";
import FmeaPage from "@/components/quality/risks/fmea-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/fmea/$fmeaId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, fmeaId } = Route.useParams();
  return <FmeaPage workspaceId={workspaceId} fmeaId={fmeaId} />;
}
