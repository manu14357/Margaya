import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { SettingsGroup, SettingsSection } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { GroupChecklist } from "@/components/workspace-group/group-checklist";
import type { NotifyTopic } from "@/fetchers/notify-group/notify-groups";
import {
  useNotifyGroups,
  useSetNotifyGroups,
} from "@/hooks/queries/notify-group/use-notify-groups";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

/** The API's limit (notify-group/topics.ts). */
const MAX_GROUPS = 10;

const TOPIC_TEXT: Record<NotifyTopic, { title: string; hint: string }> = {
  calibration_due: {
    title: "notifyGroups.calibration_due.title",
    hint: "notifyGroups.calibration_due.hint",
  },
  maintenance_order: {
    title: "notifyGroups.maintenance_order.title",
    hint: "notifyGroups.maintenance_order.hint",
  },
  work_order_completed: {
    title: "notifyGroups.work_order_completed.title",
    hint: "notifyGroups.work_order_completed.hint",
  },
};

/**
 * Module settings: the workspace groups told of one module event. Each tick
 * saves at once. Shown to people who manage workspace settings only.
 */
export function NotifyGroupsSection({
  workspaceId,
  topic,
}: {
  workspaceId: string;
  topic: NotifyTopic;
}) {
  const { t } = useTranslation();
  const { canManageWebhooks, isCheckingPermissions } = useWorkspacePermission();
  const allowed = !isCheckingPermissions && canManageWebhooks();
  const list = useNotifyGroups(workspaceId, allowed);
  const save = useSetNotifyGroups(workspaceId);
  if (!allowed) return null;

  const current = list.data?.topics.find((one) => one.topic === topic);
  const text = TOPIC_TEXT[topic];
  const change = (groupIds: string[]) =>
    save.mutate(
      { topic, groupIds },
      {
        onSuccess: () => toast.success(t("notifyGroups.saved")),
        onError: () => toast.error(t("notifyGroups.saveError")),
      },
    );

  return (
    <SettingsSection
      title={t(text.title)}
      description={
        <>
          {t(text.hint)}{" "}
          <Link
            to="/dashboard/settings/workspace/groups"
            className="rounded-sm text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("notifyGroups.manageGroups")}
          </Link>
        </>
      }
    >
      <SettingsGroup className="p-3">
        {list.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : list.isError || !current ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-destructive text-sm">
              {t("notifyGroups.loadError")}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void list.refetch()}
            >
              {t("notifyGroups.retry")}
            </Button>
          </div>
        ) : (
          <GroupChecklist
            workspaceId={workspaceId}
            value={current.groups.map((group) => group.id)}
            chosen={current.groups}
            max={MAX_GROUPS}
            legend={t("notifyGroups.legend")}
            disabled={save.isPending}
            onChange={change}
          />
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}
