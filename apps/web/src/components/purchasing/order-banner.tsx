import { Link } from "@tanstack/react-router";
import { MessageSquareText, PencilLine, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Order } from "@/fetchers/purchasing/orders";
import { cn } from "@/lib/cn";
import { formatDateMedium } from "@/lib/format";
import { can } from "./order-ui";
import { TEXT_LINK } from "./supplier-ui";

/** What holds the order up right now, or how it ended. */
export function OrderBanner({
  workspaceId,
  order,
  onDiscard,
}: {
  workspaceId: string;
  order: Order;
  /** "Drop the change", offered while one is open. */
  onDiscard: () => void;
}) {
  const { t, i18n } = useTranslation();
  if (order.status === "in_approval") {
    const waiting = (order.approval?.approvers ?? [])
      .filter((approver) => !approver.decision)
      .map((approver) => approver.name);
    return (
      <Alert variant="info">
        <ShieldCheck aria-hidden />
        <AlertTitle>{t("purchasing:orders.banner.approvalTitle")}</AlertTitle>
        <AlertDescription>
          <p>
            {waiting.length > 0
              ? t("purchasing:orders.banner.approvalWaiting", {
                  names: new Intl.ListFormat(i18n.language).format(waiting),
                })
              : t("purchasing:orders.banner.approval")}{" "}
            {order.approvalTask && (
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: order.approvalTask.projectId,
                  taskId: order.approvalTask.id,
                }}
                className={cn("font-medium underline", TEXT_LINK)}
              >
                {t("purchasing:orders.banner.approvalOpen", {
                  task: order.approvalTask.key,
                })}
              </Link>
            )}
          </p>
        </AlertDescription>
      </Alert>
    );
  }
  if (order.amending) {
    return (
      <Alert variant="warning">
        <PencilLine aria-hidden />
        <AlertTitle>{t("purchasing:orders.banner.changeTitle")}</AlertTitle>
        <AlertDescription>
          {order.changeReason && <p>{order.changeReason}</p>}
          <p>{t("purchasing:orders.banner.change")}</p>
        </AlertDescription>
        {can(order, "discard_amendment") && (
          <AlertAction>
            <Button variant="outline" size="xs" onClick={onDiscard}>
              {t("purchasing:orders.discard.submit")}
            </Button>
          </AlertAction>
        )}
      </Alert>
    );
  }
  if (order.status === "closed" || order.status === "cancelled") {
    const values = {
      name: order.closedBy?.name ?? t("purchasing:orders.someone"),
      date: order.closedAt
        ? formatDateMedium(order.closedAt, i18n.language)
        : "",
    };
    return (
      <Alert>
        <MessageSquareText aria-hidden />
        <AlertTitle>
          {order.status === "closed"
            ? t("purchasing:orders.banner.closedTitle", values)
            : t("purchasing:orders.banner.cancelledTitle", values)}
        </AlertTitle>
        {order.closeReason && (
          <AlertDescription>{order.closeReason}</AlertDescription>
        )}
      </Alert>
    );
  }
  return null;
}
