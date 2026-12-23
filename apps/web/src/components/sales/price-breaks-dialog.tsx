import { Plus, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCustomerError } from "@/components/customers/customer-ui";
import { QuantityInput } from "@/components/inventory/pickers";
import { PriceInput } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { Button } from "@/components/ui/button";
import type { PriceBreak } from "@/fetchers/customers/price-lists";
import { typedDecimal } from "@/lib/typed-decimal";

const MAX_BREAKS = 50;
const COLUMNS = "sm:grid-cols-[1fr_1.3fr_2rem]";

type Row = { key: number; minQuantity: string; unitPrice: string };

/** The rows as the API takes them; null when one has no quantity. */
export function readBreaks(
  rows: readonly Pick<Row, "minQuantity" | "unitPrice">[],
): PriceBreak[] | null {
  // A line without a price is not a price.
  const filled = rows.filter((row) => row.unitPrice.trim());
  return filled.some((row) => !row.minQuantity.trim())
    ? null
    : filled.map((row) => ({
        minQuantity: typedDecimal(row.minQuantity),
        unitPrice: typedDecimal(row.unitPrice),
      }));
}

/**
 * All prices of one item in one list, saved together. "From 1" is the normal
 * price, a larger quantity usually a cheaper one; no prices takes the item
 * off the list.
 */
export function PriceBreaksDialog({
  title,
  description,
  currency,
  unitCode,
  breaks,
  itemField,
  ready = true,
  itemKey,
  open,
  onOpenChange,
  onSave,
}: {
  title: string;
  description?: string;
  currency: string;
  unitCode: string;
  breaks: readonly PriceBreak[];
  /** Chooses the item first; its prices follow once `ready`. */
  itemField?: ReactNode;
  /** False until the item and the prices it has are known. */
  ready?: boolean;
  /** The chosen item: another one starts over with its own prices. */
  itemKey?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (breaks: PriceBreak[]) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const explain = useCustomerError();
  const nextKey = useRef(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blank = (minQuantity: string): Row => ({
    key: nextKey.current++,
    minQuantity,
    unitPrice: "",
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens or its item is known, not when the list refetches under it
  useEffect(() => {
    if (!open) return;
    setRows(
      breaks.length > 0
        ? breaks.map((price) => ({ key: nextKey.current++, ...price }))
        : [blank("1")],
    );
    setError(null);
  }, [open, ready, itemKey]);

  const patch = (key: number, change: Partial<Row>) =>
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...change } : row)),
    );

  const submit = async () => {
    const read = readBreaks(rows);
    if (!read) {
      setError(t("sales:prices.breaks.incomplete"));
      return;
    }
    setError(null);
    setPending(true);
    try {
      await onSave(read);
      onOpenChange(false);
    } catch (caught) {
      setError(explain(caught));
    } finally {
      setPending(false);
    }
  };

  const quantityLabel = t("sales:prices.breaks.from");
  const priceLabel = t("sales:prices.breaks.price");
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      submitLabel={t("customers:form.save")}
      submitDisabled={!ready}
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
    >
      {itemField}
      {!ready ? null : rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("sales:prices.breaks.allRemoved")}
        </p>
      ) : (
        <div className="space-y-2">
          <div
            aria-hidden
            className={`hidden gap-2 text-muted-foreground text-xs sm:grid ${COLUMNS}`}
          >
            <span>{quantityLabel}</span>
            <span>{priceLabel}</span>
          </div>
          <ul className="space-y-3 sm:space-y-2">
            {rows.map((row, index) => {
              const line = index + 1;
              const remove = t("sales:prices.breaks.remove", { line });
              return (
                <li
                  key={row.key}
                  className={`grid grid-cols-2 items-end gap-2 rounded-md border border-border/80 p-2.5 sm:items-center sm:border-0 sm:p-0 ${COLUMNS}`}
                >
                  <Cell label={quantityLabel}>
                    <QuantityInput
                      value={row.minQuantity}
                      unitCode={unitCode}
                      label={t("sales:prices.breaks.fromOf", { line })}
                      onChange={(minQuantity) =>
                        patch(row.key, { minQuantity })
                      }
                    />
                  </Cell>
                  <Cell label={priceLabel}>
                    <PriceInput
                      value={row.unitPrice}
                      currency={currency}
                      label={t("sales:prices.breaks.priceOf", { line })}
                      onChange={(unitPrice) => patch(row.key, { unitPrice })}
                    />
                  </Cell>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="col-span-2 justify-self-end text-muted-foreground sm:col-span-1"
                    aria-label={remove}
                    title={remove}
                    onClick={() =>
                      setRows((current) =>
                        current.filter((other) => other.key !== row.key),
                      )
                    }
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!ready || rows.length >= MAX_BREAKS}
        onClick={() =>
          setRows((current) => [
            ...current,
            blank(current.length === 0 ? "1" : ""),
          ])
        }
      >
        <Plus aria-hidden />
        {t("sales:prices.breaks.add")}
      </Button>
    </FormDialog>
  );
}

/** The column's name above its field, on phones only. */
function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1 sm:space-y-0">
      <span aria-hidden className="text-muted-foreground text-xs sm:hidden">
        {label}
      </span>
      {children}
    </div>
  );
}
