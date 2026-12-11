import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { PurchaseRequest } from "@/fetchers/purchasing/requests";
import { useOrderFromRequest } from "@/hooks/mutations/purchasing/use-purchase-request-mutations";
import { usePurchaseRequest } from "@/hooks/queries/purchasing/use-purchase-requests";
import { toast } from "@/lib/toast";
import { itemCode } from "./purchase-item-picker";
import { SupplierPicker } from "./supplier-picker";
import { FormError, FormField, usePurchasingError } from "./supplier-ui";

/**
 * Makes a draft purchase order from a request: the request's items with
 * their quantities, at the supplier's prices. A request without items gives
 * one line with its title. The order stays linked to the request.
 */
export function RequestOrderDialog({
  workspaceId,
  request,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  request: PurchaseRequest;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const supplierFieldId = useId();
  const navigate = useNavigate();
  const formatQuantity = useFormatQuantity();
  const explain = usePurchasingError();
  const detail = usePurchaseRequest(workspaceId, open ? request.taskId : null);
  const order = useOrderFromRequest(workspaceId);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Sent twice, it still makes one order.
  const submission = useSubmissionKey();
  const sending = useRef(false);

  useEffect(() => {
    if (!open) return;
    submission.settle();
    setPicked(null);
    setError(null);
  }, [open, submission]);

  const suggested =
    detail.data?.supplier ?? detail.data?.suggestedSupplier ?? null;
  const supplierId = picked ?? suggested?.id ?? null;

  // Awaited, not a mutate callback: the ordered request leaves the list, and
  // this dialog with it, often before the answer arrives.
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!supplierId || sending.current) return;
    sending.current = true;
    setError(null);
    try {
      const created = await order.mutateAsync({
        taskId: request.taskId,
        input: { supplierId, idempotencyKey: submission.keyFor(supplierId) },
      });
      toast.success(
        t("purchasing:requests.order.created", { number: created.number }),
      );
      onOpenChange(false);
      void navigate({
        to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
        params: { workspaceId, orderId: created.id },
      });
    } catch (caught) {
      setError(explain(caught));
    } finally {
      sending.current = false;
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("purchasing:requests.createOrder")}</DialogTitle>
            <DialogDescription>
              {request.key} · {request.title}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <FormField
              id={supplierFieldId}
              label={t("purchasing:requests.order.supplier")}
              hint={
                !picked && !detail.data?.supplier && suggested
                  ? t("purchasing:requests.order.suggested")
                  : undefined
              }
            >
              <SupplierPicker
                id={supplierFieldId}
                workspaceId={workspaceId}
                value={supplierId}
                onChange={setPicked}
              />
            </FormField>
            <div className="space-y-1.5">
              <p className="font-medium text-sm">
                {t("purchasing:requests.order.lines")}
              </p>
              {detail.isPending ? (
                <Skeleton className="h-10 w-full" />
              ) : detail.isError ? (
                <FormError>
                  {explain(
                    detail.error,
                    t("purchasing:requests.order.loadError"),
                  )}
                </FormError>
              ) : detail.data.items.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t("purchasing:requests.order.textLine")}
                </p>
              ) : (
                <ul className="max-h-56 divide-y divide-border/60 overflow-y-auto rounded-md border border-border bg-card">
                  {detail.data.items.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-baseline gap-2 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 flex-1 break-words">
                        <span className="me-2 font-mono text-[11px] text-muted-foreground">
                          {itemCode(item)}
                        </span>
                        {item.name}
                      </span>
                      <span className="shrink-0 text-muted-foreground tabular-nums">
                        {item.quantity === null
                          ? t("purchasing:requests.order.noQuantity")
                          : formatQuantity(item.quantity, item.unitCode)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="text-muted-foreground text-xs">
              {t("purchasing:requests.order.hint")}
            </p>
            <FormError>{error}</FormError>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!supplierId || !detail.data}
              loading={order.isPending}
            >
              {t("purchasing:requests.order.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
