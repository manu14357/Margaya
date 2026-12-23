import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import type { Order } from "@/fetchers/purchasing/orders";
import type { OrderMutations } from "@/hooks/mutations/purchasing/use-order-mutations";
import { toast } from "@/lib/toast";
import { OrderEditDialog } from "./order-edit-dialog";
import { OrderEmailDialog } from "./order-email-dialog";
import { OrderReceiveDialog } from "./order-receive-dialog";
import {
  OrderConfirmDialog,
  OrderReleaseDialog,
  ReasonDialog,
} from "./order-step-dialogs";
import { ORDER_RECORD, useOrderError, useOrderProblem } from "./order-ui";
import { ConfirmStep } from "./quote-ui";
import { ShareLinkDialog } from "./share-link-dialog";
import { useGuardedSave } from "./supplier-ui";

export type OrderStep =
  | "edit"
  | "release"
  | "amend"
  | "receive"
  | "email"
  | "confirm"
  | "links"
  | "discard"
  | "withdraw"
  | "close"
  | "cancel"
  | "reopen"
  | "delete";

/** The dialogs of an order's steps; one is open at a time. */
export function OrderDialogs({
  workspaceId,
  order,
  mutations,
  step,
  onStepChange,
}: {
  workspaceId: string;
  order: Order;
  mutations: OrderMutations;
  step: OrderStep | null;
  onStepChange: (step: OrderStep | null) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const explain = useOrderError();
  const describe = useOrderProblem();
  const failed = (caught: unknown) => toast.error(explain(caught));
  const guarded = useGuardedSave<unknown>(failed);
  const dialog = (name: OrderStep) => ({
    open: step === name,
    onOpenChange: (open: boolean) => onStepChange(open ? name : null),
  });
  const done = (message: string) => ({
    onSuccess: () => {
      toast.success(message);
      onStepChange(null);
    },
    onError: failed,
  });

  return (
    <>
      <OrderEditDialog
        workspaceId={workspaceId}
        order={order}
        update={mutations.update}
        {...dialog("edit")}
      />
      <OrderReleaseDialog
        workspaceId={workspaceId}
        order={order}
        release={mutations.release}
        {...dialog("release")}
      />
      <OrderReceiveDialog
        workspaceId={workspaceId}
        order={order}
        receive={mutations.receive}
        {...dialog("receive")}
      />
      <OrderEmailDialog
        workspaceId={workspaceId}
        order={order}
        email={mutations.email}
        {...dialog("email")}
      />
      <OrderConfirmDialog
        order={order}
        confirm={mutations.confirm}
        {...dialog("confirm")}
      />
      <ShareLinkDialog
        workspaceId={workspaceId}
        recordType={ORDER_RECORD}
        recordId={order.id}
        kind="po_ack"
        {...dialog("links")}
      />
      <ReasonDialog
        required
        title={t("purchasing:orders.change.title", { number: order.number })}
        description={t("purchasing:orders.change.description")}
        submitLabel={t("purchasing:orders.change.submit")}
        pending={mutations.amend.isPending}
        onSubmit={(reason) => mutations.amend.mutateAsync(reason ?? "")}
        {...dialog("amend")}
      />
      <ReasonDialog
        title={t("purchasing:orders.close.title", { number: order.number })}
        description={t("purchasing:orders.close.description")}
        submitLabel={t("purchasing:orders.close.submit")}
        pending={mutations.close.isPending}
        onSubmit={(reason) =>
          // Lines still to come are asked about in the preflight dialog.
          guarded.save(async (acknowledgedWarnings) => {
            const saved = await mutations.close.mutateAsync({
              reason,
              acknowledgedWarnings,
            });
            toast.success(t("purchasing:orders.toast.closed"));
            return saved;
          })
        }
        {...dialog("close")}
      />
      <ReasonDialog
        title={t("purchasing:orders.cancel.title", { number: order.number })}
        description={t("purchasing:orders.cancel.description")}
        submitLabel={t("purchasing:orders.cancel.submit")}
        dismissLabel={t("purchasing:orders.cancel.keep")}
        pending={mutations.cancel.isPending}
        onSubmit={async (reason) => {
          await mutations.cancel.mutateAsync(reason);
          toast.success(t("purchasing:orders.toast.cancelled"));
        }}
        {...dialog("cancel")}
      />
      <ConfirmStep
        title={t("purchasing:orders.discard.title")}
        description={t("purchasing:orders.discard.description", {
          revision: order.revision,
        })}
        action={t("purchasing:orders.discard.submit")}
        destructive
        pending={mutations.discardChange.isPending}
        onConfirm={() =>
          mutations.discardChange.mutate(
            undefined,
            done(t("purchasing:orders.toast.changeDropped")),
          )
        }
        {...dialog("discard")}
      />
      <ConfirmStep
        title={t("purchasing:orders.withdraw.title")}
        description={t("purchasing:orders.withdraw.description")}
        action={t("purchasing:orders.actions.withdraw")}
        pending={mutations.withdraw.isPending}
        onConfirm={() =>
          mutations.withdraw.mutate(
            undefined,
            done(t("purchasing:orders.toast.withdrawn")),
          )
        }
        {...dialog("withdraw")}
      />
      <ConfirmStep
        title={t("purchasing:orders.reopen.title", { number: order.number })}
        description={
          order.status === "cancelled"
            ? t("purchasing:orders.reopen.cancelled")
            : t("purchasing:orders.reopen.closed")
        }
        action={t("purchasing:orders.actions.reopen")}
        pending={mutations.reopen.isPending}
        onConfirm={() =>
          mutations.reopen.mutate(
            undefined,
            done(t("purchasing:orders.toast.reopened")),
          )
        }
        {...dialog("reopen")}
      />
      <ConfirmDelete
        name={order.number}
        description={t("purchasing:orders.delete.description")}
        pending={mutations.remove.isPending}
        onConfirm={() =>
          mutations.remove.mutate(undefined, {
            onSuccess: () => {
              toast.success(
                t("purchasing:orders.toast.deleted", { number: order.number }),
              );
              void navigate({
                to: "/dashboard/workspace/$workspaceId/purchasing",
                params: { workspaceId },
                search: { tab: "orders" },
                replace: true,
              });
            },
            onError: failed,
          })
        }
        {...dialog("delete")}
      />
      <PreflightDialog {...guarded.dialogProps} describe={describe} />
    </>
  );
}
