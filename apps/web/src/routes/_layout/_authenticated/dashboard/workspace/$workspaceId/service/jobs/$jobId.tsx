import { createFileRoute } from "@tanstack/react-router";
import { ServiceJobPage } from "@/components/service/job-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/service/jobs/$jobId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, jobId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <ServiceJobPage workspaceId={workspaceId} jobId={jobId} search={search} />
  );
}
