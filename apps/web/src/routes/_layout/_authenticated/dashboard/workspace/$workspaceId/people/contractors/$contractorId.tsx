import { createFileRoute } from "@tanstack/react-router";
import { ContractorPage } from "@/components/people/contractor-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/people/contractors/$contractorId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, contractorId } = Route.useParams();
  return (
    <ContractorPage workspaceId={workspaceId} contractorId={contractorId} />
  );
}
