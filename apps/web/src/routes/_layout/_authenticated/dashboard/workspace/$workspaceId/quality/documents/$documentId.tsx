import { createFileRoute } from "@tanstack/react-router";
import DocumentPage from "@/components/quality/documents/document-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/documents/$documentId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, documentId } = Route.useParams();
  return <DocumentPage workspaceId={workspaceId} documentId={documentId} />;
}
