import { createFileRoute } from "@tanstack/react-router";
import TrainingPage from "@/components/training/training-page";
import { isTrainingTab } from "@/components/training/training-ui";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/training/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isTrainingTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <TrainingPage workspaceId={workspaceId} tab={tab} search={search} />;
}
