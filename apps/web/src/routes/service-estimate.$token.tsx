import { createFileRoute } from "@tanstack/react-router";
import { PublicEstimatePage } from "@/components/service/public-estimate-page";

// Opened by a customer from a link: outside the signed-in layout, and it
// shows nothing of the workspace but what the link is about.
export const Route = createFileRoute("/service-estimate/$token")({
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  return <PublicEstimatePage token={token} />;
}
