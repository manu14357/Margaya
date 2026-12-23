import { createFileRoute } from "@tanstack/react-router";
import IssueDetailPage from "@/components/quality/issue-detail-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/issues/$issueId",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, issueId } = Route.useParams();
  return <IssueDetailPage workspaceId={workspaceId} issueId={issueId} />;
}
