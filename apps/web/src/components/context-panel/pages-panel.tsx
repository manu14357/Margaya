import { useLocation, useNavigate } from "@tanstack/react-router";
import { BookOpen, FolderHeart, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { projectIdFromPath } from "@/components/common/shell-destinations";
import {
  PanelHint,
  PanelLink,
  PanelSection,
  ProjectTile,
} from "@/components/context-panel/panel-primitives";
import CollectionDialog from "@/components/page/collections/collection-dialog";
import { useJournalNavigation } from "@/components/page/journal/use-journal-navigation";
import { Button } from "@/components/ui/button";
import { isProjectFeatureEnabled } from "@/constants/project-features";
import { usePageCollections } from "@/hooks/queries/page/use-page-collections";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

/** "Today's journal" for the project open in the Pages destination. */
function TodaysJournalLink({
  workspaceId,
  projectId,
}: {
  workspaceId: string;
  projectId: string;
}) {
  const { t } = useTranslation();
  const journal = useJournalNavigation(workspaceId, projectId);
  return (
    <PanelLink
      label={t("pages:journal.todays")}
      icon={BookOpen}
      disabled={journal.isOpening}
      onSelect={journal.openToday}
    />
  );
}

/**
 * Pages live in projects: every project with Pages turned on, the open
 * project's journal, and the reader's own collections across projects.
 */
export function PagesPanel({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { data: projects, isSuccess } = useGetProjects({ workspaceId });
  const { canReadPages, canCreatePages, isCheckingPermissions } =
    useWorkspacePermission();
  const canRead = !isCheckingPermissions && canReadPages();
  const { data: collections } = usePageCollections(workspaceId, canRead);
  const [creating, setCreating] = useState(false);
  const withPages = (projects ?? []).filter((project) =>
    isProjectFeatureEnabled(project, "pages"),
  );
  const currentProjectId = projectIdFromPath(pathname);
  const journalProject =
    currentProjectId &&
    pathname.includes(`/project/${currentProjectId}/pages`) &&
    withPages.some((project) => project.id === currentProjectId)
      ? currentProjectId
      : undefined;

  return (
    <>
      <PanelSection label={t("navigation:sidebar.projects")}>
        {isSuccess && withPages.length === 0 && (
          <PanelHint>{t("navigation:shell.noPagesProjects")}</PanelHint>
        )}
        {withPages.map((project) => {
          const path = `/dashboard/workspace/${workspaceId}/project/${project.id}/pages`;
          return (
            <PanelLink
              key={project.id}
              label={project.name}
              leading={<ProjectTile icon={project.icon} seed={project.id} />}
              active={pathname === path || pathname.startsWith(`${path}/`)}
              onSelect={() => navigate({ to: path })}
            />
          );
        })}
      </PanelSection>
      {journalProject && !isCheckingPermissions && canCreatePages() && (
        <PanelSection label={t("pages:journal.title")}>
          <TodaysJournalLink
            workspaceId={workspaceId}
            projectId={journalProject}
          />
        </PanelSection>
      )}
      {canRead && (
        <PanelSection
          label={t("pages:collections.title")}
          action={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("pages:collections.newTitle")}
              title={t("pages:collections.newTitle")}
              className="text-sidebar-foreground/70"
              onClick={() => setCreating(true)}
            >
              <Plus className="size-3.5" />
            </Button>
          }
        >
          {collections?.length === 0 && (
            <PanelHint>{t("pages:collections.sidebarEmpty")}</PanelHint>
          )}
          {collections?.map((collection) => {
            const path = `/dashboard/workspace/${workspaceId}/page-collections/${collection.id}`;
            return (
              <PanelLink
                key={collection.id}
                label={collection.name}
                icon={FolderHeart}
                active={pathname === path}
                onSelect={() => navigate({ to: path })}
              />
            );
          })}
        </PanelSection>
      )}
      <CollectionDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        onSaved={(collection) =>
          navigate({
            to: "/dashboard/workspace/$workspaceId/page-collections/$collectionId",
            params: { workspaceId, collectionId: collection.id },
          })
        }
      />
    </>
  );
}
