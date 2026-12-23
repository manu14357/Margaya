import { Puzzle } from "lucide-react";
import { useTranslation } from "react-i18next";
import ProjectLayout from "@/components/common/project-layout";
import PageTitle from "@/components/page-title";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs";
import useGetProject from "@/hooks/queries/project/use-get-project";
import { useAvailableExtensions } from "@/hooks/queries/workspace-extension/use-extensions";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { ExtensionFrame } from "./extension-frame";

/**
 * A project's Apps section: the workspace's project-tab extensions the
 * viewer may open, one at a time in a sandboxed frame, with the project as
 * context. Several extensions get a tab each (page tabs, never a side list).
 */
export default function ProjectExtensionsScreen({
  workspaceId,
  projectId,
  extensionId,
  onSelect,
}: {
  workspaceId: string;
  projectId: string;
  extensionId: string | undefined;
  onSelect: (extensionId: string) => void;
}) {
  const { t } = useTranslation();
  const { data: project } = useGetProject({ id: projectId, workspaceId });
  const { isGuest, isCheckingPermissions } = useWorkspacePermission();
  const available = useAvailableExtensions(
    workspaceId,
    "project_tab",
    !isGuest && !isCheckingPermissions,
  );
  const extensions = available.data ?? [];
  const current =
    extensions.find((extension) => extension.id === extensionId) ??
    extensions[0];

  let body: React.ReactNode;
  if (isCheckingPermissions || (available.isPending && !isGuest)) {
    body = <Skeleton className="m-4 h-[60vh]" />;
  } else if (available.isError) {
    body = (
      <p role="alert" className="p-6 text-center text-muted-foreground text-sm">
        {t("settings:extensions.frame.listError")}
      </p>
    );
  } else if (!current) {
    body = (
      <div className="flex flex-col items-center gap-2 p-10 text-center">
        <Puzzle aria-hidden className="size-6 text-muted-foreground" />
        <p className="font-medium text-sm">
          {t("settings:extensions.frame.noneTitle")}
        </p>
        <p className="max-w-sm text-muted-foreground text-sm">
          {t("settings:extensions.frame.noneDescription")}
        </p>
      </div>
    );
  } else {
    body = (
      <div className="flex min-h-0 flex-1 flex-col">
        {extensions.length > 1 && (
          <Tabs
            value={current.id}
            onValueChange={(value) => onSelect(String(value))}
            className="border-b px-3"
          >
            <TabsList
              variant="underline"
              aria-label={t("navigation:projectNav.apps")}
            >
              {extensions.map((extension) => (
                <TabsTab key={extension.id} value={extension.id}>
                  {extension.name}
                </TabsTab>
              ))}
            </TabsList>
          </Tabs>
        )}
        <ExtensionFrame
          key={`${current.id}:${projectId}`}
          workspaceId={workspaceId}
          extension={current}
          context={{ projectId }}
          className="min-h-0 flex-1"
        />
      </div>
    );
  }

  return (
    <ProjectLayout
      projectId={projectId}
      workspaceId={workspaceId}
      activeSection="apps"
    >
      <PageTitle
        title={t("settings:extensions.frame.documentTitle", {
          project: project?.name ?? "",
        })}
        hideAppName
      />
      <div className="flex h-full min-h-0 flex-1 flex-col" data-tip="page.apps">
        {body}
      </div>
    </ProjectLayout>
  );
}
