import { createFileRoute, useNavigate } from "@tanstack/react-router";
import ProjectExtensionsScreen from "@/components/workspace-extension/project-extensions-screen";

type AppsSearch = { extension?: string };

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/project/$projectId/apps/",
)({
  component: RouteComponent,
  validateSearch: (search: Record<string, unknown>): AppsSearch => ({
    extension:
      typeof search.extension === "string" && search.extension
        ? search.extension
        : undefined,
  }),
});

function RouteComponent() {
  const { workspaceId, projectId } = Route.useParams();
  const { extension } = Route.useSearch();
  const navigate = useNavigate();
  return (
    <ProjectExtensionsScreen
      workspaceId={workspaceId}
      projectId={projectId}
      extensionId={extension}
      onSelect={(next) =>
        void navigate({
          to: ".",
          search: { extension: next },
          replace: true,
        })
      }
    />
  );
}
