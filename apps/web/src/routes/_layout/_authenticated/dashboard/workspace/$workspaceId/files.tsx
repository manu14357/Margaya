import { createFileRoute } from "@tanstack/react-router";
import FileLibraryPage from "@/components/record-page/file-library-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/files",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  return <FileLibraryPage workspaceId={workspaceId} />;
}
