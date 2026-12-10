import { createFileRoute } from "@tanstack/react-router";
import ItemDetailPage, {
  isItemView,
} from "@/components/items/item-detail-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/items/item/$itemId",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    view: isItemView(search.view) ? search.view : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, itemId } = Route.useParams();
  const { view } = Route.useSearch();
  return (
    <ItemDetailPage workspaceId={workspaceId} itemId={itemId} view={view} />
  );
}
