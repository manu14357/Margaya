import { createFileRoute } from "@tanstack/react-router";
import { DocumentPage } from "@/components/inventory/document-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/inventory/documents/$documentId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, documentId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <DocumentPage
      workspaceId={workspaceId}
      documentId={documentId}
      search={search}
    />
  );
}
