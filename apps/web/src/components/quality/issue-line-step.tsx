import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SitePicker } from "@/components/inventory/pickers";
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
import type { IssueLine, LineCarryOut } from "@/fetchers/quality/quality";
import { useSetReworkDone } from "@/hooks/mutations/quality/use-quality-mutations";
import { useSupplierReturnActions } from "@/hooks/queries/purchasing/use-supplier-returns";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { CarryOutDialog } from "./issue-carry-out-dialog";
import { errorText, shortDate } from "./quality-states";

// Carrying out a decision: the one stock step that fits a line's
// disposition. Scrap and return to customer post a linked adjustment or
// shipment from the NCR; return to supplier drafts a supplier return that is
// shipped from its own page. Closing the NCR checks the steps were posted.

export type LineStep =
  | "rework_done"
  | "rework_reopen"
  | "scrap"
  | "customer"
  | "return"
  | "carried"
  | "nothing_left"
  | null;

/** The step a decided line offers, or the step it took, if any. */
export function lineStep(
  line: Pick<
    IssueLine,
    "disposition" | "itemId" | "lotId" | "reworkDoneAt" | "carryOut"
  >,
  closed: boolean,
): LineStep {
  const carried = line.carryOut;
  if (carried?.document && carried.state !== "open") return "carried";
  if (closed) return null;
  switch (line.disposition) {
    case "rework":
    case "repair":
      if (!line.lotId) return null;
      return line.reworkDoneAt ? "rework_reopen" : "rework_done";
    case "scrap":
    case "return_to_customer":
    case "return_to_supplier":
      if (!carried) return null;
      if (carried.state === "nothing_left") return "nothing_left";
      return line.disposition === "scrap"
        ? "scrap"
        : line.disposition === "return_to_customer"
          ? "customer"
          : "return";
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
  const { canAdjustStock, canMoveStock, canUpdatePurchaseOrders } =
    useWorkspacePermission();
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
  if (step === "carried" && line.carryOut?.document) {
    return <CarriedOut workspaceId={workspaceId} step={line.carryOut} />;
  }
  if (step === "nothing_left") {
    return (
      <p className="text-muted-foreground text-xs">
        {t("quality:lines.carryOut.nothingLeft")}
      </p>
    );
  }
  if (
    (step === "scrap" && canAdjustStock()) ||
    (step === "customer" && canMoveStock())
  ) {
    return (
      <>
        <Button size="xs" variant="outline" onClick={() => setScrapping(true)}>
          {step === "scrap"
            ? t("quality:lines.step.scrap")
            : t("quality:lines.carryOut.returnButton")}
        </Button>
        <CarryOutDialog
          workspaceId={workspaceId}
          issueId={issueId}
          line={line}
          open={scrapping}
          onOpenChange={setScrapping}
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

/** The posted (or waiting) stock step of a line, linked to its document. */
function CarriedOut({
  workspaceId,
  step,
}: {
  workspaceId: string;
  step: LineCarryOut;
}) {
  const { t } = useTranslation();
  const document = step.document;
  if (!document) return null;
  const done = step.state === "done";
  const label =
    step.kind === "scrap"
      ? done
        ? t("quality:lines.carryOut.scrapped")
        : t("quality:lines.carryOut.scrapWaiting")
      : step.kind === "customer_return"
        ? done
          ? t("quality:lines.carryOut.returned")
          : t("quality:lines.carryOut.returnWaiting")
        : done
          ? t("quality:lines.carryOut.supplierShipped")
          : t("quality:lines.carryOut.supplierWaiting");
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
      <span>{label}</span>
      {document.type === "supplier_return" ? (
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing/returns/$returnId"
          params={{ workspaceId, returnId: document.id }}
          className="font-medium text-foreground underline-offset-2 hover:underline"
        >
          {document.number}
        </Link>
      ) : (
        <Link
          to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
          params={{ workspaceId, documentId: document.id }}
          className="font-medium text-foreground underline-offset-2 hover:underline"
        >
          {document.number}
        </Link>
      )}
    </span>
  );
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
