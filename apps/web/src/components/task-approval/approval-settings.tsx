import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useUpdateApprovalSettings } from "@/hooks/mutations/task-approval/use-task-approval-mutations";
import { useApprovalSettings } from "@/hooks/queries/task-approval/use-task-approvals";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

const CLOSED_GROUPS = new Set(["completed", "cancelled"]);

/**
 * Per column: "require an approved approval record to move tasks in" and,
 * for done and cancelled columns, "lock tasks here". Both are off until
 * someone turns them on, so projects that don't use approvals see no change.
 */
export default function ApprovalSettings({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { canUpdateProjects, isCheckingPermissions } = useWorkspacePermission();
  const canEdit = !isCheckingPermissions && canUpdateProjects();
  const { data, isLoading } = useApprovalSettings(projectId);
  const update = useUpdateApprovalSettings(projectId);

  if (isLoading || !data) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  const columns = [...data.columns].sort((a, b) => a.position - b.position);
  const save = (
    columnId: string,
    patch: { requiresApproval?: boolean; locksTasks?: boolean },
  ) => {
    const column = columns.find((candidate) => candidate.id === columnId);
    if (!column) return;
    update.mutate(
      [
        {
          columnId,
          requiresApproval: patch.requiresApproval ?? column.requiresApproval,
          locksTasks: patch.locksTasks ?? column.locksTasks,
        },
      ],
      {
        onSuccess: () => toast.success(t("approvals:settings.saved")),
        onError: (error) =>
          toast.error(error.message || t("approvals:settings.error")),
      },
    );
  };

  return (
    <div className="space-y-3">
      {!isCheckingPermissions && !canEdit && (
        <p className="text-muted-foreground text-sm">
          {t("approvals:settings.readOnly")}
        </p>
      )}
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-muted-foreground text-xs">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-medium">
                {t("approvals:settings.column")}
              </th>
              <th scope="col" className="px-3 py-2 text-center font-medium">
                {t("approvals:settings.requiresApproval")}
              </th>
              <th scope="col" className="px-3 py-2 text-center font-medium">
                {t("approvals:settings.locksTasks")}
              </th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column) => {
              const closed = CLOSED_GROUPS.has(column.group);
              return (
                <tr key={column.id} className="border-t">
                  <th
                    scope="row"
                    className="max-w-0 truncate px-3 py-2 text-start font-normal"
                  >
                    {column.name}
                  </th>
                  <td className="px-3 py-2 text-center">
                    <Switch
                      checked={column.requiresApproval}
                      disabled={!canEdit || update.isPending}
                      aria-label={t("approvals:settings.requiresApprovalFor", {
                        column: column.name,
                      })}
                      onCheckedChange={(checked) =>
                        save(column.id, { requiresApproval: checked })
                      }
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    {closed ? (
                      <Switch
                        checked={column.locksTasks}
                        disabled={!canEdit || update.isPending}
                        aria-label={t("approvals:settings.locksTasksFor", {
                          column: column.name,
                        })}
                        onCheckedChange={(checked) =>
                          save(column.id, { locksTasks: checked })
                        }
                      />
                    ) : (
                      <span
                        className="text-muted-foreground text-xs"
                        title={t("approvals:settings.lockOpenHint")}
                      >
                        –
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground text-xs">
        {t("approvals:settings.hint")}
      </p>
    </div>
  );
}
