import { createFileRoute } from "@tanstack/react-router";
import { ReadingPage } from "@/components/ai-extract/reading-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/read-document/$readingId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, readingId } = Route.useParams();
  return <ReadingPage workspaceId={workspaceId} readingId={readingId} />;
}
