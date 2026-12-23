import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import type { Bill } from "@/fetchers/finance/bills";
import { useCreateBill } from "@/hooks/mutations/finance/use-bill-mutations";
import { FormDialog } from "../quote-forms";
import { SupplierPicker } from "../supplier-picker";
import { FormField, orNull } from "../supplier-ui";
import { useBillError } from "./bill-ui";

/**
 * A credit from a supplier: for an approved bill, for a shipped return, or
 * on its own. The lines fill from the bill or the return; the page edits
 * them after.
 */
export function CreditCreateDialog({
  workspaceId,
  source,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string;
  /** Left out: pick the supplier and add the lines by hand. */
  source?: {
    supplierId: string;
    number: string;
    creditedBillId?: string;
    supplierReturnId?: string;
  };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (credit: Bill) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useBillError();
  const create = useCreateBill(workspaceId);
  const [picked, setPicked] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPicked(null);
      setReference("");
      setDate("");
      setError(null);
    }
  }
  const supplierId = source?.supplierId ?? picked;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        source
          ? t("purchasing:bills.credit.titleFor", { number: source.number })
          : t("purchasing:bills.credit.new")
      }
      description={
        source?.supplierReturnId
          ? t("purchasing:bills.credit.fromReturn")
          : source
            ? t("purchasing:bills.credit.fromBill")
            : t("purchasing:bills.credit.byHand")
      }
      submitLabel={t("purchasing:bills.credit.submit")}
      submitDisabled={!supplierId}
      pending={create.isPending}
      error={error}
      onSubmit={() => {
        if (!supplierId) return;
        setError(null);
        create.mutate(
          {
            kind: "credit",
            supplierId,
            creditedBillId: source?.creditedBillId ?? null,
            supplierReturnId: source?.supplierReturnId ?? null,
            supplierReference: orNull(reference),
            billDate: date || null,
          },
          {
            onSuccess: (credit) => {
              onOpenChange(false);
              onCreated(credit);
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      {!source && (
        <FormField
          id={id("supplier")}
          label={t("purchasing:bills.fields.supplier")}
        >
          <SupplierPicker
            id={id("supplier")}
            workspaceId={workspaceId}
            value={picked}
            onChange={setPicked}
          />
        </FormField>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("reference")}
          label={t("purchasing:bills.credit.reference")}
          hint={t("purchasing:bills.credit.referenceHint")}
        >
          <Input
            id={id("reference")}
            maxLength={120}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        </FormField>
        <FormField
          id={id("date")}
          label={t("purchasing:bills.credit.date")}
          hint={t("purchasing:bills.create.dateHint")}
        >
          <Input
            id={id("date")}
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}
