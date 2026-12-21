import { createFileRoute } from "@tanstack/react-router";
import { PortalOrderPage } from "@/components/supplier-portal/portal-record";

export const Route = createFileRoute("/supplier-portal/orders/$orderId")({
  component: RouteComponent,
});

function RouteComponent() {
  const { orderId } = Route.useParams();
  return <PortalOrderPage orderId={orderId} />;
}
