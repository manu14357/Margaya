import { createFileRoute } from "@tanstack/react-router";
import FloorRequestPage from "@/components/maintenance/floor-request-page";

type RequestSearch = { workCenterId?: string };

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/maintenance/request",
)({
  validateSearch: (search: Record<string, unknown>): RequestSearch =>
    typeof search.workCenterId === "string" && search.workCenterId.length <= 64
      ? { workCenterId: search.workCenterId }
      : {},
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { workCenterId } = Route.useSearch();
  return (
    <FloorRequestPage workspaceId={workspaceId} workCenterId={workCenterId} />
  );
}
