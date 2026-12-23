import { createFileRoute } from "@tanstack/react-router";
import { PortalAccept } from "@/components/supplier-portal/portal-accept";

// From a supplier portal invite email. The token is the address's fragment.
export const Route = createFileRoute("/supplier-portal/accept")({
  component: PortalAccept,
});
