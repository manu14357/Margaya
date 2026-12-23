import { createFileRoute } from "@tanstack/react-router";
import { InstructionPage } from "@/components/production/instruction-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/production/instructions/$instructionId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, instructionId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <InstructionPage
      workspaceId={workspaceId}
      instructionId={instructionId}
      search={search}
    />
  );
}
