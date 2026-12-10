import { createFileRoute } from "@tanstack/react-router";
import QualityPage, {
  isQualityTab,
  type QualityTab,
} from "@/components/quality/quality-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/",
)({
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: QualityTab; containment?: "uncontained" } => ({
    tab: isQualityTab(search.tab) ? search.tab : undefined,
    // The dashboard's "Not contained" figure opens the list it counts.
    containment:
      search.containment === "uncontained" ? "uncontained" : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, containment } = Route.useSearch();
  return (
    <QualityPage
      workspaceId={workspaceId}
      tab={tab}
      containment={containment}
    />
  );
}
