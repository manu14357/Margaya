import { createFileRoute } from "@tanstack/react-router";
import PurchasingPage from "@/components/purchasing/purchasing-page";
import { isPurchasingTab } from "@/components/purchasing/purchasing-sections";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/purchasing/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isPurchasingTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <PurchasingPage workspaceId={workspaceId} tab={tab} search={search} />;
}
