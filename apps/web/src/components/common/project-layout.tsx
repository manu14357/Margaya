import { useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { AiSummaryButton } from "@/components/ai/ai-summary";
import ProjectArchivedNotice from "@/components/archives/project-archived-notice";
import ProjectCrumbSelect from "@/components/common/header/project-crumb-select";
import { TopBarRoomy } from "@/components/common/header/top-bar-label";
import Layout from "@/components/common/layout";
import { NoReadAccess } from "@/components/common/no-read-access";
import {
  type ProjectLayoutView,
  ProjectViewTabs,
} from "@/components/common/project-view-tabs";
import { ProjectTile } from "@/components/context-panel/panel-primitives";
import ProjectFirstSteps from "@/components/create-project/project-first-steps";
import FavoriteButton from "@/components/favorite/favorite-button";
import {
  KeepOfflineButton,
  KeptOfflineMarker,
} from "@/components/offline/keep-offline-button";
// Project on hold.
import ProjectHoldNotice from "@/components/project/project-hold-notice";
import ProjectLeadBadge from "@/components/project/project-lead-badge";
import ProjectPublicBadge from "@/components/publication/project-public-badge";
import CreateProjectModal from "@/components/shared/modals/create-project-modal";
import { ErrorDisplay } from "@/components/ui/error-display";
import {
  useRecordVisit,
  visitArchiveState,
} from "@/hooks/mutations/recent-visit/use-record-visit";
import useGetProject from "@/hooks/queries/project/use-get-project";
import { useWorkspaceProjectFeatures } from "@/hooks/use-project-features";
import { useProjectSections } from "@/hooks/use-project-sections";
import { useProjectWebSocket } from "@/hooks/use-project-websocket";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { noteProjectOpened } from "@/lib/offline-tasks/runtime";
import {
  type ProjectSection,
  type ProjectSectionId,
  projectSectionPath,
} from "@/lib/project-sections";
import { useUserPreferencesStore } from "@/store/user-preferences";

type ProjectLayoutProps = {
  projectId: string;
  workspaceId: string;
  /** The top bar's primary-action slot. */
  headerActions?: ReactNode;
  children: ReactNode;
  /**
   * Whether a task layout tab is selected. Defaults to true in the Tasks
   * section; false leaves the tab row without a selection (project
   * archives).
   */
  showViewSwitcher?: boolean;
  activeView?: ProjectLayoutView;
  /** Defaults to the section the pathname belongs to. */
  activeSection?: ProjectSectionId;
  /** The place after the project, e.g. a cycle switcher ("· Sprint 4"). */
  extraCrumbs?: ReactNode;
  /** On one item's screen: a `TopBarBack` to its list. */
  back?: ReactNode;
  /** Right-aligned controls on the tab row (e.g. Display). */
  tabsTrailing?: ReactNode;
};

const LAYOUT_PATHS = {
  backlog: "/dashboard/workspace/$workspaceId/project/$projectId/backlog",
  board: "/dashboard/workspace/$workspaceId/project/$projectId/board",
  // Board and List are one page; the viewMode preference picks which it draws.
  list: "/dashboard/workspace/$workspaceId/project/$projectId/board",
  spreadsheet:
    "/dashboard/workspace/$workspaceId/project/$projectId/spreadsheet",
  calendar: "/dashboard/workspace/$workspaceId/project/$projectId/calendar",
  gantt: "/dashboard/workspace/$workspaceId/project/$projectId/gantt",
} as const satisfies Record<ProjectLayoutView, string>;

function viewFromPath(pathname: string): ProjectLayoutView {
  if (pathname.includes("/backlog")) return "backlog";
  if (pathname.includes("/spreadsheet")) return "spreadsheet";
  if (pathname.includes("/calendar")) return "calendar";
  if (pathname.includes("/gantt")) return "gantt";
  return "board";
}

function isInaccessible(error: unknown) {
  return (
    error instanceof HttpError && (error.status === 404 || error.status === 403)
  );
}

/**
 * A project page: the top bar (project tile and switcher, favorite, public
 * badge, the page's place), the project's tab row, then the body.
 */
export default function ProjectLayout({
  projectId,
  workspaceId,
  headerActions,
  children,
  showViewSwitcher,
  activeView,
  activeSection: activeSectionProp,
  extraCrumbs,
  back,
  tabsTrailing,
}: ProjectLayoutProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const setViewMode = useUserPreferencesStore((state) => state.setViewMode);
  const { data: project, error: projectError } = useGetProject({
    id: projectId,
    workspaceId,
  });
  const [isCreateProjectModalOpen, setIsCreateProjectModalOpen] =
    useState(false);
  const { sections, activeSection } = useProjectSections({
    projectId,
    workspaceId,
    activeSection: activeSectionProp,
  });
  const isProjectFeatureEnabled = useWorkspaceProjectFeatures(workspaceId);
  const isTasksSection = activeSection === "tasks";
  const { cannotReadTasks } = useWorkspacePermission();
  const tasksOff = isTasksSection && cannotReadTasks();
  const shouldShowViewSwitcher = showViewSwitcher ?? isTasksSection;

  useProjectWebSocket(projectId);
  useRecordVisit({
    workspaceId,
    entityType: "project",
    entityId: projectId,
    archived: visitArchiveState(project),
  });

  // Recently opened projects stay available offline once any project is.
  const projectName = project?.name;
  useEffect(() => {
    if (projectName)
      noteProjectOpened({ projectId, workspaceId, name: projectName });
  }, [projectId, projectName, workspaceId]);

  const resolvedView = activeView ?? viewFromPath(location.pathname);

  const goToView = (view: ProjectLayoutView, targetProjectId = projectId) => {
    navigate({
      to: LAYOUT_PATHS[view],
      params: { workspaceId, projectId: targetProjectId },
    });
  };

  const handleSelectView = (view: ProjectLayoutView) => {
    if (view === "board" || view === "list") setViewMode(view);
    goToView(view);
  };

  const handleSelectSection = (section: ProjectSection) => {
    if (section.id === "tasks") {
      goToView("board");
      return;
    }
    navigate({ to: projectSectionPath(section, workspaceId, projectId) });
  };

  const handleProjectSwitch = (nextProjectId: string) => {
    // Outside Tasks, stay in the same section when the target project has
    // it; otherwise land on the target's board.
    if (!isTasksSection) {
      const section = sections.find(
        (candidate) => candidate.id === activeSection,
      );
      // A section without a feature (Analytics) exists in every project.
      const keepSection = section?.feature
        ? isProjectFeatureEnabled(nextProjectId, section.feature)
        : Boolean(section);
      if (section && keepSection) {
        navigate({
          to: projectSectionPath(section, workspaceId, nextProjectId),
        });
      } else {
        goToView("board", nextProjectId);
      }
      return;
    }

    goToView(resolvedView, nextProjectId);
  };

  // A project the caller can't see (another workspace's, a restricted one,
  // or a guest's link to a project she isn't in) answers 404 or 403. Show
  // only the not-found page, without this project's switcher and tabs.
  if (!project && isInaccessible(projectError)) {
    return (
      <Layout>
        <Layout.TopBar />
        <Layout.Content>
          <ErrorDisplay error={projectError} />
        </Layout.Content>
      </Layout>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        back={back}
        place={
          <>
            <TopBarRoomy hideWhen="tight">
              <ProjectTile
                icon={project?.icon}
                seed={project?.id}
                className="size-6"
              />
            </TopBarRoomy>
            <ProjectCrumbSelect
              workspaceId={workspaceId}
              projectId={projectId}
              projectName={project?.name}
              onSelectProject={handleProjectSwitch}
              onAddProject={() => setIsCreateProjectModalOpen(true)}
              // With a place after it (a cycle, a page) a long project name
              // truncates first (it shrinks eight times as fast) and leaves
              // that place room. On phones the place replaces it: the item
              // says more than its project, and the drawer switches projects.
              className={
                extraCrumbs
                  ? "min-w-14 shrink-[8] max-md:hidden md:max-w-36 xl:max-w-64"
                  : undefined
              }
            />
            {project && (
              <TopBarRoomy>
                <span
                  className={cn(
                    "hidden items-center gap-1",
                    extraCrumbs ? "md:flex" : "sm:flex",
                  )}
                >
                  <FavoriteButton
                    workspaceId={workspaceId}
                    entityType="project"
                    entityId={projectId}
                    placeholder={{
                      name: project.name,
                      icon: project.icon,
                      key: project.slug,
                    }}
                  />
                  <KeepOfflineButton
                    project={{ projectId, workspaceId, name: project.name }}
                  />
                  <ProjectPublicBadge
                    projectId={projectId}
                    isPublic={Boolean(project.isPublic)}
                  />
                  <ProjectLeadBadge
                    workspaceId={workspaceId}
                    leadUserId={project.leadUserId}
                  />
                  {isTasksSection && (
                    <AiSummaryButton
                      kind="project"
                      id={projectId}
                      projectId={projectId}
                      workspaceId={workspaceId}
                      name={project.name}
                    />
                  )}
                </span>
              </TopBarRoomy>
            )}
            {/* On phones the keep-offline button steps out (the project's
                menu has it); the mark still says the project is kept. */}
            {project && !extraCrumbs && (
              <KeptOfflineMarker projectId={projectId} className="sm:hidden" />
            )}
            {/* The item's place shows at every width. The crumbs' switchers
                shrink and truncate with an ellipsis (buttons do not shrink by
                default), never cut off mid-word, and keep a short name
                whole. Below xl their section link ("Cycles /") steps out:
                the back button and the selected tab already lead there. */}
            {extraCrumbs && (
              <span className="flex min-w-0 items-center gap-1 max-xl:[&_a+span]:hidden max-xl:[&_a]:hidden [&_a]:shrink-0 [&_button]:min-w-20 [&_button]:shrink">
                <span
                  aria-hidden
                  className="text-muted-foreground/60 max-md:hidden"
                >
                  ·
                </span>
                {extraCrumbs}
              </span>
            )}
          </>
        }
        actions={headerActions}
      />

      <ProjectViewTabs
        projectId={projectId}
        workspaceId={workspaceId}
        sections={sections}
        activeSection={activeSection}
        activeView={shouldShowViewSwitcher && !tasksOff ? resolvedView : null}
        onSelectView={handleSelectView}
        onSelectSection={handleSelectSection}
        trailing={tabsTrailing}
      />

      <ProjectArchivedNotice project={project} />
      <ProjectHoldNotice project={project} />
      {isTasksSection && !tasksOff && <ProjectFirstSteps project={project} />}

      <Layout.Content>{tasksOff ? <NoReadAccess /> : children}</Layout.Content>

      <CreateProjectModal
        open={isCreateProjectModalOpen}
        onClose={() => setIsCreateProjectModalOpen(false)}
      />
    </Layout>
  );
}
