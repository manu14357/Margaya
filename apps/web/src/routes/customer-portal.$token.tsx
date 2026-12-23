import { createFileRoute } from "@tanstack/react-router";
import { CustomerPortalPage } from "@/components/customers/customer-portal-page";

// Opened by a customer from a link: outside the signed-in layout, and it
// shows nothing of the workspace but what the link is about.
export const Route = createFileRoute("/customer-portal/$token")({
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  return <CustomerPortalPage token={token} />;
}
