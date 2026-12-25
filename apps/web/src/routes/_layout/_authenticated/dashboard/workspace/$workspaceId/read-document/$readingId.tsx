import { createFileRoute } from "@tanstack/react-router";
import { ReadingPage } from "@/components/ai-extract/reading-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/read-document/$readingId",
)({
  // The app the document is for: the rail and its panel stay on it.
  validateSearch: (search: Record<string, unknown>): { app?: string } =>
    typeof search.app === "string" ? { app: search.app } : {},
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, readingId } = Route.useParams();
  return <ReadingPage workspaceId={workspaceId} readingId={readingId} />;
}
