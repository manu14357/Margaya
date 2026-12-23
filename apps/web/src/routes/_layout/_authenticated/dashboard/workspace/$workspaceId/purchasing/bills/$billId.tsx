import { createFileRoute } from "@tanstack/react-router";
import { BillPage } from "@/components/purchasing/bills/bill-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/purchasing/bills/$billId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, billId } = Route.useParams();
  const search = Route.useSearch();
  return <BillPage workspaceId={workspaceId} billId={billId} search={search} />;
}
