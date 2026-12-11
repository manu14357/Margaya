import { Link } from "@tanstack/react-router";
import { FileDown, GitBranchPlus, PackageOpen, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  LoadError,
  MetaLine,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Order } from "@/fetchers/purchasing/orders";
import { useTakeBackReceipt } from "@/hooks/mutations/purchasing/use-order-mutations";
import { useOrderRevisions } from "@/hooks/queries/purchasing/use-orders";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { ReasonDialog } from "./order-step-dialogs";
import { useLineQuantity } from "./order-ui";
import { Money } from "./price";
import { useDay } from "./quote-ui";
import { TEXT_LINK } from "./supplier-ui";

/** What arrived on this order, newest first. */
export function OrderReceipts({
  workspaceId,
  order,
  action,
}: {
  workspaceId: string;
  order: Order;
  /** "Receive", while something is still to come. */
  action?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const { canReadStock, canAdjustStock } = useWorkspacePermission();
  // A receipt is a stock document; its page needs the Inventory app. Without
  // it, a mistake is taken back here.
  const opens = order.inventoryOn && canReadStock();
  const takesBack = !order.inventoryOn && canAdjustStock();
  const takeBack = useTakeBackReceipt(workspaceId);
  const [asked, setAsked] = useState<{ id: string; number: string } | null>(
    null,
  );
  const [asking, setAsking] = useState(false);
  if (order.receipts.length === 0) {
    return (
      <EmptyState
        icon={<PackageOpen aria-hidden />}
        title={t("purchasing:orders.receipts.emptyTitle")}
        description={t("purchasing:orders.receipts.emptyDescription")}
        action={action}
      />
    );
  }
  return (
    <>
      <SectionList>
        {order.receipts.map((receipt) => (
          <li
            key={receipt.id}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              {opens ? (
                <Link
                  to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
                  params={{ workspaceId, documentId: receipt.id }}
                  className={`font-medium font-mono text-sm ${TEXT_LINK}`}
                >
                  {receipt.number}
                </Link>
              ) : (
                <span className="font-medium font-mono text-sm">
                  {receipt.number}
                </span>
              )}
              {receipt.status === "voided" && (
                <Badge variant="secondary">
                  {t("purchasing:orders.receipts.voided")}
                </Badge>
              )}
            </span>
            <MetaLine
              parts={[
                receipt.postingDate ? day(receipt.postingDate) : null,
                receipt.siteName,
                receipt.reference
                  ? t("purchasing:orders.receipts.slip", {
                      number: receipt.reference,
                    })
                  : null,
                receipt.receivedBy,
              ]}
            />
            {takesBack && receipt.status === "posted" && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("purchasing:orders.receipts.takeBackOne", {
                  number: receipt.number,
                })}
                onClick={() => {
                  setAsked({ id: receipt.id, number: receipt.number });
                  setAsking(true);
                }}
              >
                <Undo2 aria-hidden />
                {t("purchasing:orders.receipts.takeBack")}
              </Button>
            )}
          </li>
        ))}
      </SectionList>
      <ReasonDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("purchasing:orders.receipts.takeBackTitle", {
          number: asked?.number ?? "",
        })}
        description={t("purchasing:orders.receipts.takeBackDescription")}
        submitLabel={t("purchasing:orders.receipts.takeBack")}
        required
        pending={takeBack.isPending}
        onSubmit={async (reason) => {
          if (!asked || !reason) return;
          await takeBack.mutateAsync({ id: asked.id, reason });
          toast.success(t("purchasing:orders.receipts.takenBack"));
        }}
      />
    </>
  );
}

/** Every release with its reason, what changed, and its PDF. */
export function OrderRevisions({
  workspaceId,
  order,
  onDownload,
  downloading,
}: {
  workspaceId: string;
  order: Order;
  onDownload: (revision: number) => void;
  downloading: boolean;
}) {
  const { t, i18n } = useTranslation();
  const quantity = useLineQuantity();
  const query = useOrderRevisions(workspaceId, order.id);
  if (query.isError) {
    return <LoadError onRetry={() => void query.refetch()} />;
  }
  if (!query.data) {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }
  if (query.data.revisions.length === 0) {
    return (
      <EmptyState
        icon={<GitBranchPlus aria-hidden />}
        title={t("purchasing:orders.revisions.emptyTitle")}
        description={t("purchasing:orders.revisions.emptyDescription")}
      />
    );
  }
  return (
    <SectionList>
      {query.data.revisions.map((revision) => {
        const { changes } = revision;
        const download = t("purchasing:orders.revisions.download", {
          revision: revision.revision,
        });
        return (
          <li key={revision.revision} className="space-y-1 px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="font-medium text-sm">
                {t("purchasing:orders.revision", {
                  revision: revision.revision,
                })}
              </span>
              <span className="flex items-center gap-2">
                <Money
                  value={revision.total}
                  currency={revision.currency}
                  className="font-medium text-sm"
                />
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={download}
                  title={download}
                  disabled={downloading}
                  onClick={() => onDownload(revision.revision)}
                >
                  <FileDown aria-hidden />
                </Button>
              </span>
            </div>
            <MetaLine
              parts={[
                formatDateTime(revision.createdAt, i18n.language),
                revision.createdBy,
                t("purchasing:orders.list.lines", {
                  count: revision.lineCount,
                }),
              ]}
            />
            {revision.reason && (
              <p className="break-words text-sm">{revision.reason}</p>
            )}
            {changes && (
              <ul className="list-disc ps-4 text-muted-foreground text-xs leading-5">
                {changes.added.map((line, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two lines may read the same
                  <li key={`added-${index}`}>
                    {t("purchasing:orders.revisions.added", { line })}
                  </li>
                ))}
                {changes.removed.map((line, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two lines may read the same
                  <li key={`removed-${index}`}>
                    {t("purchasing:orders.revisions.removed", { line })}
                  </li>
                ))}
                {changes.quantities.map((change, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two lines may read the same
                  <li key={`quantity-${index}`}>
                    {t("purchasing:orders.revisions.quantity", {
                      line: change.line,
                      from: quantity(change.from, null),
                      to: quantity(change.to, null),
                    })}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </SectionList>
  );
}
