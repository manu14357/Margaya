import { createFileRoute } from "@tanstack/react-router";
import { QuotePage } from "@/components/purchasing/quote-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/purchasing/quotes/$quoteId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, quoteId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <QuotePage workspaceId={workspaceId} quoteId={quoteId} search={search} />
  );
}
