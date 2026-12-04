import { createFileRoute } from "@tanstack/react-router";
import RequestStatusPage from "@/components/request-form/request-status-page";

// A request-form reporter's private status link. Outside the signed-in
// layout; it shows the status and the team's note, nothing else.
export const Route = createFileRoute("/request-status/$token")({
  component: RouteComponent,
});

function RouteComponent() {
  const { token } = Route.useParams();
  return <RequestStatusPage token={token} />;
}
