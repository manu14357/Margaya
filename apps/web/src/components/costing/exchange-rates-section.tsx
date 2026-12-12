import { Trash2 } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  useCreateExchangeRate,
  useDeleteExchangeRate,
} from "@/hooks/mutations/costing/use-costing-mutations";
import { useExchangeRates } from "@/hooks/queries/costing/use-costing";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { CostingLoadError, CostingRowsSkeleton } from "./costing-states";
import { useCostDate } from "./use-cost-date";

/**
 * Exchange rates, below the hourly rates: what one unit of a currency is
 * worth in the company currency from a day on. Work orders kept in the
 * company currency price time with Costing rates through them; each cost
 * keeps the rate it used.
 */
export function ExchangeRatesSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { day } = useCostDate();
  const ids = { currency: useId(), rate: useId(), from: useId() };
  const { canManageCostRates } = useWorkspacePermission();
  const canManage = canManageCostRates();
  const rates = useExchangeRates(workspaceId);
  const create = useCreateExchangeRate(workspaceId);
  const remove = useDeleteExchangeRate(workspaceId);
  const [currency, setCurrency] = useState("");
  const [rate, setRate] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const company = rates.data?.companyCurrency ?? "";

  const failed = (error: unknown) =>
    toast.error(
      error instanceof HttpError && error.status < 500 && error.message
        ? error.message
        : t("costing:exchange.saveError"),
    );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      {
        currency: currency.trim().toUpperCase(),
        rate: rate.trim().replace(",", "."),
        validFrom,
      },
      {
        onSuccess: () => {
          setCurrency("");
          setRate("");
          setValidFrom("");
          toast.success(t("costing:exchange.added"));
        },
        onError: failed,
      },
    );
  };

  let list: React.ReactNode;
  if (rates.isPending) list = <CostingRowsSkeleton rows={2} />;
  else if (rates.isError)
    list = <CostingLoadError onRetry={() => rates.refetch()} />;
  else if (rates.data.rates.length === 0)
    list = (
      <p className="px-3 py-3 text-muted-foreground text-sm sm:px-4">
        {t("costing:exchange.empty")}
      </p>
    );
  else
    list = (
      <ul aria-label={t("costing:exchange.title")}>
        {rates.data.rates.map((row) => (
          <li
            key={row.id}
            className="flex items-center gap-3 border-border/50 border-b px-3 py-2 sm:px-4"
          >
            <span className="min-w-0 flex-1 break-words text-sm tabular-nums">
              {t("costing:exchange.row", {
                currency: row.currency,
                rate: Number(row.rate).toString(),
                company,
              })}
              <span className="ms-2 text-muted-foreground text-xs">
                {t("costing:rates.from", { from: day(row.validFrom) })}
              </span>
            </span>
            {canManage && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("costing:exchange.delete", {
                  currency: row.currency,
                })}
                title={t("costing:exchange.delete", {
                  currency: row.currency,
                })}
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(row.id, {
                    onSuccess: () =>
                      toast.success(t("costing:exchange.deleted")),
                    onError: failed,
                  })
                }
              >
                <Trash2 aria-hidden />
              </Button>
            )}
          </li>
        ))}
      </ul>
    );

  return (
    <section
      aria-labelledby={`${ids.currency}-title`}
      className="border-border/60 border-t"
    >
      <div className="space-y-0.5 border-border/60 border-b px-3 py-2 sm:px-4">
        <h2 id={`${ids.currency}-title`} className="font-medium text-sm">
          {t("costing:exchange.title")}
        </h2>
        <p className="text-muted-foreground text-xs">
          {t("costing:exchange.hint", { company: company || "…" })}
        </p>
      </div>
      {list}
      {canManage && (
        <form
          onSubmit={submit}
          className="flex flex-wrap items-end gap-2 px-3 py-3 sm:px-4"
        >
          <div className="grid w-24 gap-1">
            <Label htmlFor={ids.currency}>
              {t("costing:exchange.currency")}
            </Label>
            <Input
              id={ids.currency}
              value={currency}
              maxLength={3}
              autoCapitalize="characters"
              placeholder={company === "EUR" ? "USD" : "EUR"}
              onChange={(event) => setCurrency(event.target.value)}
              required
            />
          </div>
          <div className="grid w-32 gap-1">
            <Label htmlFor={ids.rate}>
              {t("costing:exchange.rate", { company: company || "…" })}
            </Label>
            <Input
              id={ids.rate}
              value={rate}
              inputMode="decimal"
              placeholder="1.00"
              onChange={(event) => setRate(event.target.value)}
              required
            />
          </div>
          <div className="grid w-40 gap-1">
            <Label htmlFor={ids.from}>{t("costing:rateForm.from")}</Label>
            <Input
              id={ids.from}
              type="date"
              value={validFrom}
              onChange={(event) => setValidFrom(event.target.value)}
              required
            />
          </div>
          <Button type="submit" size="sm" loading={create.isPending}>
            {t("costing:exchange.add")}
          </Button>
        </form>
      )}
    </section>
  );
}
