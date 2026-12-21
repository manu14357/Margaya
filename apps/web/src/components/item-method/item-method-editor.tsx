import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { useItemMethod } from "@/hooks/queries/item-method/use-item-methods";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { BomLinesSection } from "./bom-lines-section";
import {
  LockBanner,
  MethodLoadError,
  MethodRowsSkeleton,
  MethodStatusBadge,
  useMethodWriter,
} from "./item-method-ui";
import { OperationsSection } from "./operations-section";
import { ReworkRoutingsSection } from "./rework-routings-section";

/**
 * One method version: its BOM grid and its routing. "edit" is the item's
 * Method tab; "draft-of-change" is a change request's draft of the item,
 * which shows the change it belongs to and leaves version actions to the
 * change request. Controls show only while the API would accept the write
 * (a draft that is not frozen, and item_method:update); the API checks again.
 */
export function ItemMethodEditor({
  workspaceId,
  itemId,
  methodId,
  mode = "edit",
}: {
  workspaceId: string;
  itemId: string;
  methodId: string;
  mode?: "edit" | "draft-of-change";
}) {
  const { t } = useTranslation();
  const { canUpdateItemMethods, isCheckingPermissions } =
    useWorkspacePermission();
  const { data, isPending, isError, refetch } = useItemMethod(
    workspaceId,
    methodId,
  );
  const writer = useMethodWriter(workspaceId);

  if (isPending) {
    return (
      <div className="space-y-4">
        <MethodRowsSkeleton rows={3} />
        <MethodRowsSkeleton rows={2} />
      </div>
    );
  }
  if (isError || !data || data.method.itemId !== itemId) {
    return <MethodLoadError onRetry={() => void refetch()} />;
  }

  const editable =
    data.lock.editable && !isCheckingPermissions && canUpdateItemMethods();

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {mode === "draft-of-change" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <MethodStatusBadge status={data.method.status} />
          <span className="text-muted-foreground">
            {t("itemMethods:editor.version", { version: data.method.version })}
          </span>
          {data.changeRequest && (
            <Badge variant="info" size="sm">
              {t("itemMethods:editor.changeRequest", {
                number: data.changeRequest.number,
              })}
            </Badge>
          )}
        </div>
      )}
      <LockBanner lock={data.lock} />
      {data.method.note && (
        <p className="whitespace-pre-wrap break-words text-muted-foreground text-sm">
          {data.method.note}
        </p>
      )}
      <BomLinesSection
        workspaceId={workspaceId}
        detail={data}
        editable={editable}
        writer={writer}
      />
      <OperationsSection
        workspaceId={workspaceId}
        detail={data}
        editable={editable}
        writer={writer}
      />
      <ReworkRoutingsSection
        workspaceId={workspaceId}
        detail={data}
        editable={editable}
      />
      {writer.dialog}
    </div>
  );
}
