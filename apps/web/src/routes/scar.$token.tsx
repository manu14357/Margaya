import { createFileRoute } from "@tanstack/react-router";
import { PublicScarPage } from "@/components/quality/suppliers/public-scar-page";

// Opened by a supplier from a link: outside the signed-in layout, and it
// shows nothing of the workspace but the request itself.
export const Route = createFileRoute("/scar/$token")({
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  return <PublicScarPage token={token} />;
}
