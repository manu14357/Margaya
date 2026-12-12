import {
  showsManufacturing,
  type WorkspaceKind,
  workspaceKindOf,
} from "@margaya/apps";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";

/**
 * The active workspace's type: what it is for. It only decides what is shown
 * and suggested (plant dashboard, plant words); apps and permissions still
 * decide what is allowed. `isLoading` stays true until the workspace is
 * known, so a projects workspace never flashes manufacturing.
 */
export function useWorkspaceKind(): {
  kind: WorkspaceKind;
  showsManufacturing: boolean;
  isLoading: boolean;
} {
  const { data: workspace, isLoading } = useActiveWorkspace();
  const kind = workspaceKindOf(
    (workspace as { kind?: unknown } | null | undefined)?.kind,
  );
  return {
    kind,
    showsManufacturing: showsManufacturing(kind),
    isLoading: isLoading || !workspace,
  };
}

export default useWorkspaceKind;
