import type { PosedPart } from "@margaya/file-preview";
import { ListOrdered } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type OrderStep, suggestStepOrder } from "@/lib/instruction-order";
import { toast } from "@/lib/toast";

/**
 * "Suggest order": a proposed step order read from the model's parts tree,
 * shown as a preview. Nothing moves until the person uses it.
 */
export function InstructionOrderPanel({
  steps,
  parts,
  ready,
  pending,
  onUse,
}: {
  /** Every step in its current order, with what it shows on this model. */
  steps: ReadonlyArray<OrderStep & { title: string }>;
  parts: readonly PosedPart[];
  /** The model is open and its parts are read. */
  ready: boolean;
  pending: boolean;
  onUse: (stepIds: string[]) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [suggested, setSuggested] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const ids = steps.map((step) => step.id);
  // A step added, removed or moved meanwhile makes the preview stale.
  const preview =
    suggested &&
    suggested.length === ids.length &&
    suggested.every((id) => ids.includes(id))
      ? suggested
      : null;

  const suggest = () => {
    setSuggested(null);
    if (!ready || parts.length === 0) {
      setNote(t("production:instructions.model.order.openModel"));
      return;
    }
    const modelled = steps.filter((step) =>
      (step.partIds ?? []).some((id) => parts.some((part) => part.id === id)),
    );
    if (modelled.length < 2) {
      setNote(t("production:instructions.model.order.tooFew"));
      return;
    }
    const next = suggestStepOrder(parts, steps);
    if (next.every((id, index) => id === ids[index])) {
      setNote(t("production:instructions.model.order.same"));
      return;
    }
    setNote(null);
    setSuggested(next);
  };

  const use = async () => {
    if (!preview) return;
    try {
      await onUse(preview);
      setSuggested(null);
      toast.success(t("production:instructions.model.order.used"));
    } catch (caught) {
      toast.error(
        errorText(caught, t("production:instructions.actions.failed")),
      );
    }
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <p className="font-medium text-sm">
          {t("production:instructions.model.order.title")}
        </p>
        <p className="text-muted-foreground text-sm">
          {t("production:instructions.model.order.help")}
        </p>
        <Button size="sm" variant="outline" onClick={suggest}>
          <ListOrdered aria-hidden />
          {t("production:instructions.model.order.suggest")}
        </Button>
        {note && (
          <p role="status" className="text-muted-foreground text-sm">
            {note}
          </p>
        )}
      </div>
      {preview && (
        <section
          aria-label={t("production:instructions.model.order.preview")}
          className="space-y-2"
        >
          <p className="font-medium text-sm">
            {t("production:instructions.model.order.preview")}
          </p>
          <ol className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-md border border-border bg-card">
            {preview.map((id, index) => {
              const step = steps.find((one) => one.id === id);
              const was = ids.indexOf(id) + 1;
              return (
                <li
                  key={id}
                  className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm"
                >
                  <span
                    aria-hidden
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-medium text-xs tabular-nums"
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words">
                    <span className="sr-only">
                      {t("production:instructions.steps.number", {
                        number: index + 1,
                      })}
                      :{" "}
                    </span>
                    {step?.title}
                  </span>
                  {was !== index + 1 && (
                    <Badge variant="outline" size="sm">
                      {t("production:instructions.model.order.was", {
                        number: was,
                      })}
                    </Badge>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" loading={pending} onClick={() => void use()}>
              {t("production:instructions.model.order.use")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => setSuggested(null)}
            >
              {t("production:instructions.model.order.keep")}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
