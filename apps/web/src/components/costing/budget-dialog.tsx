import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import type { ProjectCostSummary } from "@/fetchers/costing/costing";
import { useSetProjectBudget } from "@/hooks/mutations/costing/use-costing-mutations";
import { moneyInputValue, parseMoneyInput } from "@/lib/costing/money";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

const KINDS = ["total", "labour", "expense", "material"] as const;
type Kind = (typeof KINDS)[number];

/**
 * Sets a project's budgets: a total (amount and hours) and, optionally, one
 * per cost kind. An emptied field clears that budget.
 */
export function BudgetDialog({
  workspaceId,
  projectId,
  summary,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  projectId: string;
  summary: ProjectCostSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const currency = summary.currency;
  const idPrefix = useId();
  const save = useSetProjectBudget(workspaceId, projectId);
  const labels: Record<Kind, string> = {
    total: t("costing:budget.total"),
    labour: t("costing:kinds.labour"),
    expense: t("costing:kinds.expense"),
    material: t("costing:kinds.material"),
  };
  const initial = () => {
    const values = {} as Record<Kind, string>;
    for (const kind of KINDS) {
      const budget = summary.budgets.find((item) => item.kind === kind);
      values[kind] =
        budget?.amountMinor !== null && budget?.amountMinor !== undefined
          ? moneyInputValue(budget.amountMinor, currency)
          : "";
    }
    const minutes = summary.budgets.find(
      (item) => item.kind === "total",
    )?.minutes;
    return { values, hours: minutes ? String(minutes / 60) : "" };
  };
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initial());
      setError(null);
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const budgets: {
      kind: Kind;
      amountMinor: number | null;
      minutes?: number | null;
    }[] = [];
    for (const kind of KINDS) {
      const raw = form.values[kind].trim();
      const amountMinor = raw ? parseMoneyInput(raw, currency) : null;
      if (raw && amountMinor === null) {
        return setError(
          t("costing:budget.amountInvalid", { kind: labels[kind] }),
        );
      }
      budgets.push({ kind, amountMinor });
    }
    const hoursText = form.hours.trim().replace(",", ".");
    const hours = hoursText ? Number(hoursText) : null;
    if (hours !== null && (!Number.isFinite(hours) || hours < 0)) {
      return setError(t("costing:budget.hoursInvalid"));
    }
    const total = budgets.find((item) => item.kind === "total");
    if (total) total.minutes = hours === null ? null : Math.round(hours * 60);
    setError(null);
    save.mutate(
      { budgets },
      {
        onSuccess: () => {
          toast.success(t("costing:budget.saved"));
          onOpenChange(false);
        },
        onError: (failure) =>
          setError(
            failure instanceof HttpError && failure.message
              ? failure.message
              : t("costing:budget.saveError"),
          ),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("costing:budget.title")}</DialogTitle>
            <DialogDescription>
              {t("costing:budget.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-3">
            {KINDS.map((kind) => (
              <div key={kind} className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-${kind}`}>
                  {t("costing:budget.amountFor", {
                    kind: labels[kind],
                    currency,
                  })}
                </Label>
                <Input
                  id={`${idPrefix}-${kind}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={form.values[kind]}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      values: { ...current.values, [kind]: event.target.value },
                    }))
                  }
                />
              </div>
            ))}
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-hours`}>
                {t("costing:budget.hours")}
              </Label>
              <Input
                id={`${idPrefix}-hours`}
                inputMode="decimal"
                autoComplete="off"
                value={form.hours}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    hours: event.target.value,
                  }))
                }
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t("costing:budget.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
