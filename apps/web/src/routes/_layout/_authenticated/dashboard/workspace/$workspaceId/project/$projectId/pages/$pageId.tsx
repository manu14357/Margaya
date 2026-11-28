import { createFileRoute, useNavigate } from "@tanstack/react-router";
import PageScreen from "@/components/page/page-screen";
import type { PagePanel, PageView } from "@/types/page";

type PageSearchParams = {
  panel?: PagePanel;
  version?: string;
  /** `?view=canvas` opens the page as its canvas; absent: as last viewed. */
  view?: PageView;
};

const PANELS: readonly string[] = ["outline", "info", "comments", "history"];

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId",
)({
  component: RouteComponent,
  validateSearch: (search: Record<string, unknown>): PageSearchParams => ({
    panel:
      typeof search.panel === "string" && PANELS.includes(search.panel)
        ? (search.panel as PagePanel)
        : undefined,
    version:
      typeof search.version === "string" && search.version
        ? search.version
        : undefined,
    view:
      search.view === "canvas" || search.view === "page"
        ? search.view
        : undefined,
  }),
});

function RouteComponent() {
  const { workspaceId, projectId, pageId } = Route.useParams();
  const { panel, version, view } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  return (
    <PageScreen
      key={pageId}
      workspaceId={workspaceId}
      projectId={projectId}
      pageId={pageId}
      panel={panel}
      versionId={version}
      view={view}
      onSearchChange={(next) =>
        // Panels and versions replace each other; the view stays.
        navigate({
          search: (previous: PageSearchParams) => ({
            ...next,
            view: previous.view,
          }),
          replace: true,
        })
      }
      onViewChange={(next) =>
        navigate({
          search: (previous: PageSearchParams) => ({ ...previous, view: next }),
          replace: true,
        })
      }
    />
  );
}
