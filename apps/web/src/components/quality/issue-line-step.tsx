import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SitePicker } from "@/components/inventory/pickers";
import { AdjustStockDialog } from "@/components/inventory/stock-dialogs";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { IssueLine } from "@/fetchers/quality/quality";
import { useSetReworkDone } from "@/hooks/mutations/quality/use-quality-mutations";
import { useSupplierReturnActions } from "@/hooks/queries/purchasing/use-supplier-returns";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { errorText, shortDate } from "./quality-states";

// Carrying out a decision: the one stock step that fits a line's
// disposition. Each opens the normal form of that step, so nothing moves
// until a person confirms it there.

export type LineStep =
  | "rework_done"
  | "rework_reopen"
  | "scrap"
  | "return"
  | null;

/** The step a decided line offers, if any. */
export function lineStep(
  line: Pick<IssueLine, "disposition" | "itemId" | "lotId" | "reworkDoneAt">,
  closed: boolean,
): LineStep {
  if (closed) return null;
  switch (line.disposition) {
    case "rework":
    case "repair":
      if (!line.lotId) return null;
      return line.reworkDoneAt ? "rework_reopen" : "rework_done";
    case "scrap":
      return line.itemId ? "scrap" : null;
    case "return_to_supplier":
      return line.itemId ? "return" : null;
    default:
      return null;
  }
}

export function IssueLineStep({
  workspaceId,
  issueId,
  line,
  closed,
  canDecide,
}: {
  workspaceId: string;
  issueId: string;
  line: IssueLine;
  closed: boolean;
  canDecide: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { canAdjustStock, canUpdatePurchaseOrders } = useWorkspacePermission();
  const rework = useSetReworkDone(workspaceId, issueId);
  const [scrapping, setScrapping] = useState(false);
  const [returning, setReturning] = useState(false);
  const step = lineStep(line, closed);
  const done = line.reworkDoneAt ? (
    <span className="text-muted-foreground text-xs">
      {t("quality:lines.step.reworkDoneOn", {
        date: shortDate(line.reworkDoneAt, i18n.language),
      })}
    </span>
  ) : null;
  const setDone = (value: boolean) =>
    rework.mutate(
      { lineId: line.id, done: value },
      {
        onSuccess: () =>
          toast.success(
            value
              ? t("quality:lines.step.reworkDoneToast")
              : t("quality:lines.step.reworkReopenedToast"),
          ),
        onError: (caught) =>
          toast.error(errorText(caught, t("quality:toast.saveError"))),
      },
    );

  if (step === "rework_done") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs">
          {t("quality:lines.step.reworkWaiting")}
        </span>
        {canDecide && (
          <Button
            size="xs"
            variant="outline"
            loading={rework.isPending}
            onClick={() => setDone(true)}
          >
            {t("quality:lines.step.reworkDone")}
          </Button>
        )}
      </div>
    );
  }
  if (step === "rework_reopen") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {done}
        {canDecide && (
          <Button
            size="xs"
            variant="ghost"
            loading={rework.isPending}
            onClick={() => setDone(false)}
          >
            {t("quality:lines.step.reworkReopen")}
          </Button>
        )}
      </div>
    );
  }
  if (step === "scrap" && canAdjustStock()) {
    return (
      <>
        <Button size="xs" variant="outline" onClick={() => setScrapping(true)}>
          {t("quality:lines.step.scrap")}
        </Button>
        <AdjustStockDialog
          workspaceId={workspaceId}
          open={scrapping}
          onOpenChange={setScrapping}
          defaults={{ itemId: line.itemId, lotId: line.lotId }}
        />
      </>
    );
  }
  if (step === "return" && canUpdatePurchaseOrders()) {
    return (
      <>
        <Button size="xs" variant="outline" onClick={() => setReturning(true)}>
          {t("quality:lines.step.return")}
        </Button>
        <StartReturnDialog
          workspaceId={workspaceId}
          issueId={issueId}
          line={line}
          open={returning}
          onOpenChange={setReturning}
        />
      </>
    );
  }
  return null;
}

/** A draft supplier return for one line; it is shipped from its own page. */
function StartReturnDialog({
  workspaceId,
  issueId,
  line,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  issueId: string;
  line: IssueLine;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const ids = { supplier: useId(), site: useId(), quantity: useId() };
  const { create } = useSupplierReturnActions(workspaceId);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(
    line.quantity !== null ? String(line.quantity) : "",
  );
  const valid = Number(quantity) > 0;
  const start = async () => {
    try {
      const created = await create.mutateAsync({
        supplierId,
        siteId,
        qualityIssueId: issueId,
        reason: line.description,
        lines: [
          {
            itemId: line.itemId,
            quantity: quantity.trim(),
            reason: line.description,
          },
        ],
      });
      onOpenChange(false);
      void navigate({
        to: "/dashboard/workspace/$workspaceId/purchasing/returns/$returnId",
        params: { workspaceId, returnId: created.id },
      });
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("quality:lines.step.returnTitle")}</DialogTitle>
          <DialogDescription>
            {t("quality:lines.step.returnDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={ids.supplier}>
              {t("quality:lines.step.supplier")}
            </Label>
            <SupplierPicker
              id={ids.supplier}
              workspaceId={workspaceId}
              value={supplierId}
              onChange={setSupplierId}
              itemId={line.itemId ?? undefined}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.site}>{t("quality:lines.step.site")}</Label>
            <SitePicker
              id={ids.site}
              workspaceId={workspaceId}
              value={siteId}
              onChange={setSiteId}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.quantity}>
              {t("quality:lines.step.quantity")}
            </Label>
            <Input
              id={ids.quantity}
              inputMode="decimal"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            loading={create.isPending}
            disabled={!supplierId || !siteId || !valid}
            onClick={() => void start()}
          >
            {t("quality:lines.step.returnStart")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
