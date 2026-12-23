import { createFileRoute } from "@tanstack/react-router";
import { SkillPage } from "@/components/people/skill-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/people/skills/$skillId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, skillId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <SkillPage workspaceId={workspaceId} skillId={skillId} search={search} />
  );
}
