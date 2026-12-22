import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { readQuantity } from "@/components/material-planning/planning-words";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { useQuoteError } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ItemDetail } from "@/fetchers/item/item";
import { useCreateRfq } from "@/hooks/queries/purchasing/use-rfqs";
import { useItemSuppliers } from "@/hooks/queries/purchasing/use-suppliers";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

/** Suppliers worth asking: active ones that sell this item. */
export function suppliersToAsk(
  rows: readonly {
    active: boolean;
    supplier: { id: string; status: string };
  }[],
): string[] {
  return [
    ...new Set(
      rows
        .filter((row) => row.active && row.supplier.status === "active")
        .map((row) => row.supplier.id),
    ),
  ];
}

/**
 * "Request a quote" from an item: a request for quote with the item as its
 * one line and, when the person may read them, the item's suppliers asked
 * already. Opens the new request, where it is checked and sent.
 */
export function ItemQuoteRequestDialog({
  workspaceId,
  item,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  item: ItemDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const navigate = useNavigate();
  const explain = useQuoteError();
  const create = useCreateRfq(workspaceId);
  const { canReadSuppliers, isCheckingPermissions } = useWorkspacePermission();
  const mayReadSuppliers = !isCheckingPermissions && canReadSuppliers();
  const suppliers = useItemSuppliers(
    workspaceId,
    item.id,
    open && mayReadSuppliers,
  );
  const known = suppliersToAsk(suppliers.data?.items ?? []);
  const [title, setTitle] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [askKnown, setAskKnown] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the item refetches under it
  useEffect(() => {
    if (!open) return;
    setTitle(
      t("items:quoteRequest.defaultTitle", {
        number: item.number,
        name: item.name,
      }),
    );
    setQuantity("1");
    setAskKnown(true);
    setError(null);
  }, [open]);

  const amount = readQuantity(quantity);
  const submit = () => {
    if (!amount) return;
    setError(null);
    create.mutate(
      {
        title: title.trim(),
        lines: [{ itemId: item.id, quantities: [amount] }],
        ...(askKnown && known.length > 0 ? { supplierIds: known } : {}),
      },
      {
        onSuccess: (saved) => {
          toast.success(
            t("purchasing:quotes.toast.created", { number: saved.number }),
          );
          onOpenChange(false);
          void navigate({
            to: "/dashboard/workspace/$workspaceId/purchasing/rfqs/$rfqId",
            params: { workspaceId, rfqId: saved.id },
          });
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("items:quoteRequest.title")}
      description={t("items:quoteRequest.description")}
      submitLabel={t("purchasing:quotes.form.create")}
      submitDisabled={!title.trim() || !amount}
      pending={create.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField
        id={`${baseId}-title`}
        label={t("purchasing:quotes.form.title")}
      >
        <Input
          id={`${baseId}-title`}
          value={title}
          maxLength={200}
          required
          autoComplete="off"
          onChange={(event) => setTitle(event.target.value)}
        />
      </FormField>
      <FormField
        id={`${baseId}-quantity`}
        label={t("items:quoteRequest.quantity", { unit: item.unit.code })}
      >
        <Input
          id={`${baseId}-quantity`}
          inputMode="decimal"
          value={quantity}
          aria-invalid={quantity !== "" && !amount}
          onChange={(event) => setQuantity(event.target.value)}
        />
      </FormField>
      {known.length > 0 && (
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${baseId}-suppliers`}
            className="mt-0.5"
            checked={askKnown}
            onCheckedChange={(checked) => setAskKnown(checked === true)}
          />
          <Label
            htmlFor={`${baseId}-suppliers`}
            className="font-normal leading-5"
          >
            {t("items:quoteRequest.askSuppliers", { count: known.length })}
          </Label>
        </div>
      )}
    </FormDialog>
  );
}
