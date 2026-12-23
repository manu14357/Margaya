import { createFileRoute } from "@tanstack/react-router";
import QualityPage, {
  isQualityTab,
  type QualityTab,
} from "@/components/quality/quality-page";
import { type ModuleSearch, readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/quality/",
)({
  validateSearch: (
    search: Record<string, unknown>,
  ): ModuleSearch & {
    tab?: QualityTab;
    containment?: "uncontained";
    chart?: string;
  } => ({
    // The documents list keeps its filters in the address.
    ...readModuleSearch(search),
    tab: isQualityTab(search.tab) ? search.tab : undefined,
    // The dashboard's "Not contained" figure opens the list it counts.
    containment:
      search.containment === "uncontained" ? "uncontained" : undefined,
    // The open control chart: "<plan family>:<characteristic key>".
    chart: typeof search.chart === "string" ? search.chart : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, containment, chart, ...search } = Route.useSearch();
  return (
    <QualityPage
      workspaceId={workspaceId}
      tab={tab}
      containment={containment}
      chart={chart}
      search={search}
    />
  );
}
