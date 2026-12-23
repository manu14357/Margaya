import { createFileRoute } from "@tanstack/react-router";
import ScarPage from "@/components/quality/suppliers/scar-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/scars/$scarId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, scarId } = Route.useParams();
  return <ScarPage workspaceId={workspaceId} scarId={scarId} />;
}
