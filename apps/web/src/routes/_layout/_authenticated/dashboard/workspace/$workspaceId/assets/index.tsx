import { createFileRoute } from "@tanstack/react-router";
import AssetsPage from "@/components/asset-register/assets-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/assets/",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  return <AssetsPage workspaceId={workspaceId} />;
}
