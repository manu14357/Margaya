import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { useDescribeMethodProblem } from "@/components/item-method/item-method-ui";
import { FormDialog } from "@/components/purchasing/quote-forms";
import type {
  SavedOrderMethod,
  WorkOrder,
} from "@/fetchers/production/work-orders";
import { useWorkOrderMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { toast } from "@/lib/toast";
import { useOrderError } from "./order-ui";

/**
 * Writes the order's operations and materials back to its item as a new
 * draft method. Nothing is activated; the draft waits on the item.
 */
export function OrderSaveMethodDialog({
  workspaceId,
  order,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: Pick<WorkOrder, "id" | "number" | "item">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const explain = useOrderError();
  const describe = useDescribeMethodProblem();
  const { saveMethod } = useWorkOrderMutations({
    workspaceId,
    orderId: order.id,
  });
  const [error, setError] = useState<string | null>(null);
  const asked = useAskedSave<SavedOrderMethod>((caught) =>
    setError(explain(caught)),
  );

  const submit = () => {
    setError(null);
    void asked.save(async (acknowledgedWarnings) => {
      const saved = await saveMethod.mutateAsync(
        acknowledgedWarnings.length > 0 ? acknowledgedWarnings : undefined,
      );
      onOpenChange(false);
      toast.success(
        t("production:orders.saveMethod.saved", { version: saved.version }),
        {
          action: {
            label: t("production:orders.saveMethod.open"),
            onClick: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/items/item/$itemId",
                params: { workspaceId, itemId: order.item.id },
                search: { view: "method" },
              }),
          },
        },
      );
      return saved;
    });
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setError(null);
          onOpenChange(next);
        }}
        title={t("production:orders.saveMethod.title", {
          item: order.item.name,
        })}
        description={t("production:orders.saveMethod.description", {
          number: order.number,
        })}
        submitLabel={t("production:orders.saveMethod.submit")}
        pending={saveMethod.isPending}
        error={error}
        onSubmit={submit}
      >
        <ul className="list-disc space-y-1 ps-5 text-muted-foreground text-sm">
          <li>{t("production:orders.saveMethod.keeps")}</li>
          <li>{t("production:orders.saveMethod.rework")}</li>
          <li>{t("production:orders.saveMethod.draft")}</li>
        </ul>
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}
