import { UserRoundCheck, UserRoundMinus, UserRoundPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { RecordFiles } from "@/components/record-page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  CustomerSharedFile,
  ShareFileInput,
} from "@/fetchers/customers/customers";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import { useFileSharing } from "@/hooks/mutations/customers/use-customer-mutations";
import { useCustomerSharedFiles } from "@/hooks/queries/customers/use-customers";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { CUSTOMER_RECORD, useCustomerError } from "./customer-ui";

/** Like the API: a customer's page serves pictures and PDFs only. */
const SHAREABLE = /^(image\/(avif|gif|jpeg|png|webp)|application\/pdf)\b/i;

/**
 * Whether a customer may see a file, and the change. For the files of a
 * record use <CustomerFiles>; a service job's task attachments use this with
 * `fileKind: "task_attachment"`.
 */
export function useShareWithCustomer(
  workspaceId: string,
  record: Pick<ShareFileInput, "customerId" | "recordType" | "recordId">,
  enabled = true,
) {
  const { t } = useTranslation();
  const { canReadCustomers, canShareWithCustomers } = useWorkspacePermission();
  const explain = useCustomerError();
  const list = useCustomerSharedFiles(
    workspaceId,
    record,
    enabled && canReadCustomers(),
  );
  const { share, unshare } = useFileSharing(workspaceId);
  const onError = (caught: unknown) => toast.error(explain(caught));
  const of = (fileKind: ShareFileInput["fileKind"], fileId: string) =>
    list.data?.files.find(
      (file) => file.fileKind === fileKind && file.fileId === fileId,
    );
  return {
    canShare: canShareWithCustomers(),
    isShareable: (mimeType: string) => SHAREABLE.test(mimeType),
    isShared: (fileKind: ShareFileInput["fileKind"], fileId: string) =>
      Boolean(of(fileKind, fileId)),
    toggle: (
      fileKind: ShareFileInput["fileKind"],
      file: { id: string; name: string },
    ) => {
      const shared = of(fileKind, file.id);
      if (shared) {
        unshare.mutate(
          { id: shared.id, customerId: record.customerId },
          {
            onSuccess: () =>
              toast.success(t("customers:files.stopped", { name: file.name })),
            onError,
          },
        );
        return;
      }
      share.mutate(
        { ...record, fileKind, fileId: file.id },
        {
          onSuccess: () =>
            toast.success(t("customers:files.done", { name: file.name })),
          onError,
        },
      );
    },
  };
}

/** The mark on a file its customer can see. */
export function SharedWithCustomerBadge() {
  const { t } = useTranslation();
  return (
    <Badge variant="info" size="sm">
      <UserRoundCheck aria-hidden />
      {t("customers:files.shared")}
    </Badge>
  );
}

/**
 * The files of a record a customer is named on (a quote, order, invoice,
 * job, unit, return, or the customer), each with "Share with customer".
 */
export function CustomerFiles({
  workspaceId,
  customerId,
  recordType,
  recordId,
  canEdit,
  title,
  compact,
}: {
  workspaceId: string;
  customerId: string;
  recordType: ShareFileInput["recordType"];
  recordId: string;
  canEdit: boolean;
  title?: string;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const sharing = useShareWithCustomer(workspaceId, {
    customerId,
    recordType,
    recordId,
  });
  const extraOf = (file: RecordFile) => {
    const shared = sharing.isShared("record_file", file.id);
    const may =
      sharing.canShare && (shared || sharing.isShareable(file.mimeType));
    return {
      mark: shared ? <SharedWithCustomerBadge /> : undefined,
      action: may
        ? {
            label: shared
              ? t("customers:files.stop")
              : t("customers:files.share"),
            icon: shared ? UserRoundMinus : UserRoundPlus,
            onSelect: () =>
              sharing.toggle("record_file", {
                id: file.id,
                name: file.fileName,
              }),
          }
        : undefined,
    };
  };
  return (
    <RecordFiles
      workspaceId={workspaceId}
      recordType={recordType}
      recordId={recordId}
      canEdit={canEdit}
      title={title}
      compact={compact}
      extraOf={extraOf}
    />
  );
}

/** Files of other records this customer can see, so none is forgotten. */
export function SharedElsewhere({
  workspaceId,
  customerId,
}: {
  workspaceId: string;
  customerId: string;
}) {
  const { t } = useTranslation();
  const { canShareWithCustomers } = useWorkspacePermission();
  const explain = useCustomerError();
  const { unshare } = useFileSharing(workspaceId);
  const list = useCustomerSharedFiles(workspaceId, { customerId });
  const files = (list.data?.files ?? []).filter(
    (file) => file.recordType !== CUSTOMER_RECORD,
  );
  if (files.length === 0) return null;
  const stop = (file: CustomerSharedFile) =>
    unshare.mutate(
      { id: file.id, customerId },
      { onError: (caught) => toast.error(explain(caught)) },
    );
  return (
    <RecordSection
      id={`customer-shared-${customerId}`}
      title={t("customers:files.elsewhere")}
    >
      <SectionList>
        {files.map((file) => (
          <li
            key={file.id}
            className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
          >
            <span className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
              {file.fileName}
              <span className="block text-muted-foreground text-xs">
                {[file.recordNumber, file.recordTitle]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            {canShareWithCustomers() && (
              <Button
                variant="ghost"
                size="xs"
                disabled={unshare.isPending}
                aria-label={t("customers:files.stopNamed", {
                  name: file.fileName,
                })}
                onClick={() => stop(file)}
              >
                {t("customers:files.stop")}
              </Button>
            )}
          </li>
        ))}
      </SectionList>
    </RecordSection>
  );
}
