import { createFileRoute } from "@tanstack/react-router";
import { ServiceFloorJobPage } from "@/components/service/floor-job-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/service/floor/jobs/$jobId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, jobId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <ServiceFloorJobPage
      workspaceId={workspaceId}
      jobId={jobId}
      search={search}
    />
  );
}
