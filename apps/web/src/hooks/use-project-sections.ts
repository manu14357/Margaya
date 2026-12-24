import { useLocation } from "@tanstack/react-router";
import { useMemo } from "react";
import { useHasProjectExtensions } from "@/hooks/queries/workspace-extension/use-extensions";
import { useProjectFeatures } from "@/hooks/use-project-features";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import {
  getVisibleProjectSections,
  type ProjectSectionId,
  resolveActiveSection,
  shouldShowSectionStrip,
} from "@/lib/project-sections";

/**
 * The sections a project shows, the active one, and whether the strip is
 * worth rendering. Nothing shows until the project has loaded, so plain
 * projects never flash a strip.
 */
export function useProjectSections({
  projectId,
  workspaceId,
  activeSection,
}: {
  projectId: string;
  workspaceId: string;
  activeSection?: ProjectSectionId;
}) {
  const location = useLocation();
  const { isEnabled, project } = useProjectFeatures({
    projectId,
    workspaceId,
  });
  const { canReadAnalytics, cannotReadTasks, isCheckingPermissions, isGuest } =
    useWorkspacePermission();
  const tasksOff = cannotReadTasks();
  // Capability-gated sections wait for the permission check, so they never
  // flash in and out.
  const canReadAnalyticsNow = !isCheckingPermissions && canReadAnalytics();
  const hasExtensions = useHasProjectExtensions(
    workspaceId,
    !isCheckingPermissions && !isGuest,
  );

  const sections = useMemo(
    () =>
      project
        ? getVisibleProjectSections(isEnabled, undefined, (capability) =>
            capability === "readAnalytics"
              ? canReadAnalyticsNow
              : capability === "projectExtensions" && hasExtensions,
          ).filter((section) => section.id !== "tasks" || !tasksOff)
        : [],
    [project, isEnabled, canReadAnalyticsNow, hasExtensions, tasksOff],
  );

  return {
    sections,
    showStrip: shouldShowSectionStrip(sections),
    activeSection: activeSection ?? resolveActiveSection(location.pathname),
  };
}
