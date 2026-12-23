import { createFileRoute } from "@tanstack/react-router";
import ServicePage from "@/components/service/service-page";
import { isServiceTab } from "@/components/service/service-sections";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/service/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isServiceTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <ServicePage workspaceId={workspaceId} tab={tab} search={search} />;
}
