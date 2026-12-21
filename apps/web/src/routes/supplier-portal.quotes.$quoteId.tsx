import { createFileRoute } from "@tanstack/react-router";
import { PortalQuotePage } from "@/components/supplier-portal/portal-record";

export const Route = createFileRoute("/supplier-portal/quotes/$quoteId")({
  component: RouteComponent,
});

function RouteComponent() {
  const { quoteId } = Route.useParams();
  return <PortalQuotePage quoteId={quoteId} />;
}
