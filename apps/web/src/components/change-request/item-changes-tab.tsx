import { Link } from "@tanstack/react-router";
import { GitPullRequestArrow } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useChangeRequests } from "@/hooks/queries/change-request/use-change-requests";
import { useItem } from "@/hooks/queries/item/use-items";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { CreateChangeRequestDialog } from "./change-request-dialogs";
import { itemText } from "./change-request-ui";
import {
  ChangeRequestsList,
  useOpenChangeRequest,
} from "./change-requests-list";

/**
 * "This item is on N open change requests": a quiet line for the item page,
 * linking the first one. Nothing while there are none, or for people who may
 * not read change requests.
 */
export function ItemChangeBanner({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const { t } = useTranslation();
  const { canReadChangeRequests, isCheckingPermissions } =
    useWorkspacePermission();
  const mayRead = !isCheckingPermissions && canReadChangeRequests();
  const open = useChangeRequests(
    workspaceId,
    { stage: "open", itemId, limit: "1" } as Parameters<
      typeof useChangeRequests
    >[1],
    mayRead,
  );
  const total = open.data?.total ?? 0;
  const first = open.data?.changeRequests[0];
  if (!mayRead || total === 0 || !first) return null;
  return (
    <output
      className="flex flex-wrap items-center gap-x-2 gap-y-1 border-border/50 border-b bg-amber-500/8 px-3 py-2 text-sm sm:px-4"
      data-slot="item-change-banner"
    >
      <GitPullRequestArrow
        aria-hidden
        className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
      />
      <span>{t("changeRequests:banner.text", { count: total })}</span>
      <Link
        to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
        params={{
          workspaceId,
          projectId: first.projectId,
          taskId: first.taskId,
        }}
        className="font-medium text-primary underline-offset-4 hover:underline"
      >
        {t("changeRequests:banner.open", { number: first.number })}
      </Link>
    </output>
  );
}

/** An item's Changes tab: its change history, raising a new one with it. */
export function ItemChangesTab({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const item = useItem(workspaceId, itemId);
  const label = item.data ? itemText(item.data) : "";
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
      <ItemChangeBanner workspaceId={workspaceId} itemId={itemId} />
      <ChangeRequestsList
        workspaceId={workspaceId}
        itemId={itemId}
        newFor={
          item.data ? { id: itemId, label, supply: item.data.supply } : null
        }
      />
    </div>
  );
}

/** "Create change request" from the item's menu: opens the new one's task. */
export function ItemNewChangeDialog({
  workspaceId,
  item,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  item: { id: string; label: string; supply: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const openChangeRequest = useOpenChangeRequest(workspaceId);
  return (
    <CreateChangeRequestDialog
      workspaceId={workspaceId}
      open={open}
      onOpenChange={onOpenChange}
      item={item}
      onCreated={openChangeRequest}
    />
  );
}
