import { Link } from "@tanstack/react-router";
import { MessageSquareText, ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { SalesOrder } from "@/fetchers/sales/orders";
import { cn } from "@/lib/cn";
import { formatDateMedium } from "@/lib/format";

/** What holds the order up right now, or how it ended. */
export function SalesOrderBanner({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: SalesOrder;
}) {
  const { t, i18n } = useTranslation();
  if (order.status === "in_approval") {
    const waiting = (order.approval?.approvers ?? [])
      .filter((approver) => !approver.decision)
      .map((approver) => approver.name);
    const task = order.approval?.task;
    return (
      <Alert variant="info">
        <ShieldCheck aria-hidden />
        <AlertTitle>{t("sales:orders.banner.approvalTitle")}</AlertTitle>
        <AlertDescription>
          <p>
            {waiting.length > 0
              ? t("sales:orders.banner.approvalWaiting", {
                  names: new Intl.ListFormat(i18n.language).format(waiting),
                })
              : t("sales:orders.banner.approval")}{" "}
            {task && (
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: task.projectId,
                  taskId: task.id,
                }}
                className={cn("font-medium underline", TEXT_LINK)}
              >
                {t("sales:orders.banner.approvalOpen", { task: task.key })}
              </Link>
            )}
          </p>
        </AlertDescription>
      </Alert>
    );
  }
  if (order.needsApproval) {
    return (
      <Alert variant="warning">
        <ShieldAlert aria-hidden />
        <AlertTitle>{t("sales:orders.banner.grownTitle")}</AlertTitle>
        <AlertDescription>{t("sales:orders.banner.grown")}</AlertDescription>
      </Alert>
    );
  }
  if (order.status === "closed" || order.status === "cancelled") {
    const closed = order.status === "closed";
    const by = closed ? order.closedBy : order.cancelledBy;
    const at = closed ? order.closedAt : order.cancelledAt;
    const values = {
      name: by?.name ?? t("sales:orders.someone"),
      date: at ? formatDateMedium(at, i18n.language) : "",
    };
    return (
      <Alert>
        <MessageSquareText aria-hidden />
        <AlertTitle>
          {closed
            ? t("sales:orders.banner.closedTitle", values)
            : t("sales:orders.banner.cancelledTitle", values)}
        </AlertTitle>
        {!closed && order.cancelReason && (
          <AlertDescription>{order.cancelReason}</AlertDescription>
        )}
      </Alert>
    );
  }
  return null;
}
