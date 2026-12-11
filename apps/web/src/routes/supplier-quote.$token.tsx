import { createFileRoute } from "@tanstack/react-router";
import { PublicQuotePage } from "@/components/purchasing/public-quote-page";

// Opened by a supplier from a link: outside the signed-in layout, and it
// shows nothing of the workspace but the request itself.
export const Route = createFileRoute("/supplier-quote/$token")({
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  return <PublicQuotePage token={token} />;
}
