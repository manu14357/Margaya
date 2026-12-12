import { createFileRoute } from "@tanstack/react-router";
import { PublicQuotePage } from "@/components/sales/public-quote-page";

// Opened by a customer from a link: outside the signed-in layout, and it
// shows nothing of the workspace but what the link is about.
export const Route = createFileRoute("/quote/$token")({
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  return <PublicQuotePage token={token} />;
}
