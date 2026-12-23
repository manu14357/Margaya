import { UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useGroups } from "@/hooks/queries/workspace-group/use-groups";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { groupAdditions } from "@/lib/group-additions";
import type { TaskAssignee } from "@/lib/task-assignees";

/**
 * Workspace groups at the top of the assignee list: one click adds the
 * group's people who can be assigned here and aren't yet, up to the limit.
 * Nothing shows while the workspace has no groups.
 */
export function AssigneeGroupRows({
  workspaceId,
  people,
  selectedIds,
  room,
  needle,
  disabled,
  onAdd,
}: {
  workspaceId: string;
  people: readonly TaskAssignee[] | undefined;
  selectedIds: readonly string[];
  /** How many more people may be assigned. */
  room: number;
  needle: string;
  disabled: boolean;
  onAdd: (userIds: string[]) => void;
}) {
  const { t } = useTranslation();
  // Guests can't list groups (no workspace:read), so they don't ask.
  const { isGuest, isCheckingPermissions } = useWorkspacePermission();
  const groups = useGroups(workspaceId, !isGuest && !isCheckingPermissions);
  if (!groups.data || groups.data.length === 0 || !people) return null;
  const matching = needle
    ? groups.data.filter((group) => group.name.toLowerCase().includes(needle))
    : groups.data;
  if (matching.length === 0) return null;

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is not allowed inside a menu.
    <div
      role="group"
      aria-label={t("tasks:assignees.groups")}
      className="space-y-0.5 border-border border-b pb-1"
    >
      {matching.map((group) => {
        const toAdd = groupAdditions(
          group.memberIds,
          people,
          selectedIds,
          room,
        );
        return (
          <Button
            key={group.id}
            type="button"
            variant="ghost"
            size="sm"
            role="menuitem"
            className="h-8 w-full justify-start gap-2 px-2"
            disabled={disabled || toAdd.length === 0}
            onClick={() => onAdd(toAdd)}
            aria-label={t("tasks:assignees.addGroupAria", {
              name: group.name,
              count: toAdd.length,
            })}
          >
            <span className="w-3 shrink-0" />
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
              <UsersRound className="size-3.5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 truncate text-left text-sm">
              {group.name}
            </span>
            <span className="shrink-0 text-muted-foreground text-xs">
              {toAdd.length > 0
                ? t("tasks:assignees.addGroupCount", { count: toAdd.length })
                : t("tasks:assignees.groupAllAdded")}
            </span>
          </Button>
        );
      })}
    </div>
  );
}
