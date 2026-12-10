import { useMutation, useQueryClient } from "@tanstack/react-query";
import holdProject from "@/fetchers/project/hold-project";
import { costingKeys } from "@/hooks/queries/costing/costing-query-keys";
import { invalidateProjectListQueries } from "./invalidate-project-list-queries";

/**
 * Puts a project on hold or resumes it. The project (its banner), project
 * lists and the Costing projects list refresh; other tabs follow
 * PROJECT_UPDATED and PROJECTS_UPDATED.
 */
export function useHoldProject() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      projectId: string;
      workspaceId: string;
      held: boolean;
      reason?: string;
    }) => holdProject(input),
    onSuccess: (_project, { workspaceId }) => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      invalidateProjectListQueries(queryClient, workspaceId);
      void queryClient.invalidateQueries({
        queryKey: costingKeys.workspace(workspaceId),
      });
    },
  });
}

export default useHoldProject;
