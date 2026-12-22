import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import { setIssueSupplier } from "@/fetchers/quality/supplier-quality";
import { qualityKeys } from "@/hooks/queries/quality/use-quality";
import { IssueFormDialog } from "./issue-form-dialog";

/**
 * "Open NCR" from another record's page (a supplier or service return): the
 * NCR form filled from that record. Once the NCR exists it names the
 * supplier (when given and allowed), the opener links it back to its record,
 * and the NCR opens.
 */
export function OpenNcrDialog({
  workspaceId,
  open,
  onOpenChange,
  defaults,
  supplierId,
  onCreated,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaults: NonNullable<ComponentProps<typeof IssueFormDialog>["defaults"]>;
  supplierId?: string | null;
  /** Links the new NCR to the record; a failure leaves the NCR as it is. */
  onCreated?: (issueId: string) => Promise<unknown> | undefined;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  if (!open) return null;
  return (
    <IssueFormDialog
      workspaceId={workspaceId}
      open={open}
      onOpenChange={onOpenChange}
      defaults={defaults}
      onCreated={async (issueId) => {
        // Naming the supplier needs the right to see suppliers; without it
        // the NCR stays without one.
        if (supplierId) {
          await setIssueSupplier(issueId, supplierId).catch(() => undefined);
          void queryClient.invalidateQueries({
            queryKey: qualityKeys.all(workspaceId),
          });
        }
        await onCreated?.(issueId)?.catch(() => undefined);
        void navigate({
          to: "/dashboard/workspace/$workspaceId/quality/issues/$issueId",
          params: { workspaceId, issueId },
        });
      }}
    />
  );
}
