import { createFileRoute } from "@tanstack/react-router";
import OrderDetailPage from "@/components/maintenance/order-detail-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/maintenance/orders/$orderId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, orderId } = Route.useParams();
  return <OrderDetailPage workspaceId={workspaceId} orderId={orderId} />;
}
