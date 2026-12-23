import { useId, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useCreateInspectionLot,
  useInspectionPlans,
} from "@/hooks/queries/quality/use-inspection";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { errorText } from "../quality-states";

/**
 * Opens a lot by hand on an active plan: a sample from a batch, a check of
 * stock already on the shelf. Receipts and production open their own.
 */
export function OpenLotDialog({
  workspaceId,
  open,
  onOpenChange,
  onOpened,
  planId: fixedPlanId,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpened: (lotId: string) => void;
  /** Opened from a plan's page: that plan. */
  planId?: string;
}) {
  const { t } = useTranslation();
  const ids = { plan: useId(), size: useId(), reference: useId() };
  const plans = useInspectionPlans(workspaceId, { status: "active" }, open);
  const [planId, setPlanId] = useState(fixedPlanId ?? "");
  const [size, setSize] = useState("");
  const [reference, setReference] = useState("");
  const create = useCreateInspectionLot(workspaceId);
  const options = plans.data?.plans ?? [];
  const chosen = options.find((plan) => plan.id === planId);
  const lotSize = typedDecimal(size);
  const valid = Boolean(planId && lotSize && Number(lotSize) > 0);

  const close = (next: boolean) => {
    if (!next) {
      setPlanId(fixedPlanId ?? "");
      setSize("");
      setReference("");
    }
    onOpenChange(next);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid || !lotSize) return;
    create.mutate(
      { planId, lotSize, reference: reference.trim() || null },
      {
        onSuccess: (lot) => {
          toast.success(t("quality:lots.toast.opened", { number: lot.number }));
          close(false);
          onOpened(lot.id);
        },
        onError: (caught) =>
          toast.error(errorText(caught, t("quality:toast.saveError"))),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:lots.openTitle")}</DialogTitle>
            <DialogDescription>
              {t("quality:lots.openDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {!fixedPlanId && (
              <div className="space-y-1.5">
                <Label htmlFor={ids.plan}>
                  {t("quality:lots.fields.plan")}
                </Label>
                {plans.isSuccess && options.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    {t("quality:lots.noActivePlans")}
                  </p>
                ) : (
                  <Select
                    value={planId}
                    onValueChange={(next) => setPlanId(String(next ?? ""))}
                  >
                    <SelectTrigger id={ids.plan} className="w-full">
                      <SelectValue>
                        {chosen
                          ? `${chosen.number} · ${chosen.name}`
                          : t("quality:lots.choosePlan")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {options.map((plan) => (
                        <SelectItem key={plan.id} value={plan.id}>
                          {plan.number} · {plan.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={ids.size}>
                {t("quality:lots.fields.lotSize")}
              </Label>
              <Input
                id={ids.size}
                inputMode="decimal"
                value={size}
                onChange={(event) => setSize(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.reference}>
                {t("quality:lots.fields.reference")}
              </Label>
              <Input
                id={ids.reference}
                value={reference}
                maxLength={200}
                onChange={(event) => setReference(event.target.value)}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => close(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={create.isPending} disabled={!valid}>
              {t("quality:lots.open")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
