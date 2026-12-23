import { createFileRoute } from "@tanstack/react-router";
import { InvoicePage } from "@/components/sales/invoice-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/sales/invoices/$invoiceId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, invoiceId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <InvoicePage
      workspaceId={workspaceId}
      invoiceId={invoiceId}
      search={search}
    />
  );
}
