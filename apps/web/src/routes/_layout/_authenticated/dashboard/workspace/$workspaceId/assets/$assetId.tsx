import { createFileRoute } from "@tanstack/react-router";
import AssetDetailPage from "@/components/asset-register/asset-detail-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/assets/$assetId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, assetId } = Route.useParams();
  return <AssetDetailPage workspaceId={workspaceId} assetId={assetId} />;
}
