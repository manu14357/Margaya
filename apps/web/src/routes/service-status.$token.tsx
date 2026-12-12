import { createFileRoute } from "@tanstack/react-router";
import { PublicServiceStatusPage } from "@/components/service/public-service-status-page";

// Opened by a customer from a link: outside the signed-in layout, and it
// shows nothing of the workspace but what the link is about.
export const Route = createFileRoute("/service-status/$token")({
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  return <PublicServiceStatusPage token={token} />;
}
