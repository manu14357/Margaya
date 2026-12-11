import { createFileRoute } from "@tanstack/react-router";
import { PublicOrderPage } from "@/components/purchasing/public-order-page";

// Opened by a supplier from a link: outside the signed-in layout, and it
// shows nothing of the workspace but the order itself.
export const Route = createFileRoute("/order-confirmation/$token")({
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  return <PublicOrderPage token={token} />;
}
