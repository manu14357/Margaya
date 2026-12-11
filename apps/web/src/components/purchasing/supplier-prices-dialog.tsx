import { Plus, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { QuantityInput } from "@/components/inventory/pickers";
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
import type { SupplierItem } from "@/fetchers/purchasing/suppliers";
import { useSupplierItemMutations } from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { PriceInput } from "./price";
import { itemCode } from "./purchase-item-picker";
import { FormError, usePurchasingError } from "./supplier-ui";

const MAX_BREAKS = 50;
const COLUMNS = "sm:grid-cols-[1fr_1.3fr_5rem_9.5rem_2rem]";

type Row = {
  key: number;
  minQuantity: string;
  unitPrice: string;
  currency: string;
  validFrom: string;
};

/**
 * All price breaks of one item at one supplier, saved together. "From 1" is
 * the normal price, a larger quantity a cheaper one.
 */
export function SupplierPricesDialog({
  workspaceId,
  link,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  link: SupplierItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const explain = usePurchasingError();
  const { setPrices } = useSupplierItemMutations(workspaceId);
  const nextKey = useRef(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);

  const blank = (minQuantity: string): Row => ({
    key: nextKey.current++,
    minQuantity,
    unitPrice: "",
    currency: link.supplier.currency,
    validFrom: "",
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the list refetches under it
  useEffect(() => {
    if (!open) return;
    setRows(
      link.prices.length > 0
        ? link.prices.map((price) => ({
            key: nextKey.current++,
            minQuantity: price.minQuantity,
            unitPrice: price.unitPrice ?? "",
            currency: price.currency,
            validFrom: price.validFrom ?? "",
          }))
        : [blank("1")],
    );
    setError(null);
  }, [open]);

  const patch = (key: number, change: Partial<Row>) =>
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...change } : row)),
    );

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    // A line without a price is not a price.
    const filled = rows.filter((row) => row.unitPrice.trim());
    if (filled.some((row) => !row.minQuantity || row.currency.length !== 3)) {
      setError(t("purchasing:suppliers.prices.incomplete"));
      return;
    }
    setPrices.mutate(
      {
        supplierId: link.supplier.id,
        supplierItemId: link.id,
        prices: filled.map((row) => ({
          minQuantity: row.minQuantity,
          unitPrice: typedDecimal(row.unitPrice),
          currency: row.currency.toUpperCase(),
          validFrom: row.validFrom || null,
        })),
      },
      {
        onSuccess: () => {
          toast.success(t("purchasing:suppliers.prices.saved"));
          onOpenChange(false);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  const columns = {
    quantity: t("purchasing:suppliers.prices.fromQuantity"),
    price: t("purchasing:suppliers.prices.price"),
    currency: t("purchasing:suppliers.fields.currency"),
    validFrom: t("purchasing:suppliers.prices.validFrom"),
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("purchasing:suppliers.prices.title", {
                item: `${itemCode(link.item)} ${link.item.name}`,
              })}
            </DialogTitle>
            <DialogDescription>
              {t("purchasing:suppliers.prices.description", {
                unit: link.purchaseUnit.code,
                supplier: link.supplier.name,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-3">
            {rows.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t("purchasing:suppliers.prices.allRemoved")}
              </p>
            ) : (
              <>
                <div
                  aria-hidden
                  className={`hidden gap-2 text-muted-foreground text-xs sm:grid ${COLUMNS}`}
                >
                  <span>{columns.quantity}</span>
                  <span>{columns.price}</span>
                  <span>{columns.currency}</span>
                  <span>{columns.validFrom}</span>
                </div>
                <ul className="space-y-3 sm:space-y-2">
                  {rows.map((row, index) => {
                    const line = index + 1;
                    const remove = t("purchasing:suppliers.prices.remove", {
                      line,
                    });
                    return (
                      <li
                        key={row.key}
                        className={`grid grid-cols-2 items-end gap-2 rounded-md border border-border/80 p-2.5 sm:items-center sm:border-0 sm:p-0 ${COLUMNS}`}
                      >
                        <Cell label={columns.quantity}>
                          <QuantityInput
                            value={row.minQuantity}
                            unitCode={link.purchaseUnit.code}
                            label={t(
                              "purchasing:suppliers.prices.fromQuantityOf",
                              { line },
                            )}
                            onChange={(minQuantity) =>
                              patch(row.key, { minQuantity })
                            }
                          />
                        </Cell>
                        <Cell label={columns.price}>
                          <PriceInput
                            value={row.unitPrice}
                            currency={row.currency.toUpperCase()}
                            label={t("purchasing:suppliers.prices.priceOf", {
                              line,
                            })}
                            onChange={(unitPrice) =>
                              patch(row.key, { unitPrice })
                            }
                          />
                        </Cell>
                        <Cell label={columns.currency}>
                          <Input
                            value={row.currency}
                            maxLength={3}
                            className="uppercase"
                            aria-label={t(
                              "purchasing:suppliers.prices.currencyOf",
                              { line },
                            )}
                            onChange={(event) =>
                              patch(row.key, {
                                currency: event.target.value.trim(),
                              })
                            }
                          />
                        </Cell>
                        <Cell label={columns.validFrom}>
                          <Input
                            type="date"
                            value={row.validFrom}
                            aria-label={t(
                              "purchasing:suppliers.prices.validFromOf",
                              { line },
                            )}
                            onChange={(event) =>
                              patch(row.key, { validFrom: event.target.value })
                            }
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
              </>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={rows.length >= MAX_BREAKS}
              onClick={() =>
                setRows((current) => [
                  ...current,
                  blank(current.length === 0 ? "1" : ""),
                ])
              }
            >
              <Plus aria-hidden />
              {t("purchasing:suppliers.prices.add")}
            </Button>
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
            <Button type="submit" loading={setPrices.isPending}>
              {t("purchasing:suppliers.form.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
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
