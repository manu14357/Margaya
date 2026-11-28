import { createFileRoute } from "@tanstack/react-router";
import CollectionScreen from "@/components/page/collections/collection-screen";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/page-collections/$collectionId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, collectionId } = Route.useParams();
  return (
    <CollectionScreen
      key={collectionId}
      workspaceId={workspaceId}
      collectionId={collectionId}
    />
  );
}
