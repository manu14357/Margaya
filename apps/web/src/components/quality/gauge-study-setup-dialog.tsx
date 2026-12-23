import { Plus, X } from "lucide-react";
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
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import type {
  GaugeStudy,
  GaugeStudyMethod,
} from "@/fetchers/quality/gauge-studies";
import {
  useCreateGaugeStudy,
  useUpdateGaugeStudy,
} from "@/hooks/mutations/quality/use-gauge-study-mutations";
import { toast } from "@/lib/toast";
import { errorText, localDay } from "./quality-states";

// Start a gauge R&R study, or change its setup: name, method, day, who
// measures, how many parts and trials, unit and tolerance.

export const STUDY_LIMITS = {
  operators: [2, 10],
  parts: [2, 30],
  trials: [2, 10],
} as const;

/** The sizes the average and range method's constants cover. */
export function averageRangeFits(
  operators: number,
  parts: number,
  trials: number,
) {
  return (
    operators >= 2 &&
    operators <= 3 &&
    trials >= 2 &&
    trials <= 3 &&
    parts >= 2 &&
    parts <= 10
  );
}

export const METHOD_KEYS: Record<
  GaugeStudyMethod,
  { label: string; hint: string }
> = {
  anova: {
    label: "quality:msa.method.anova",
    hint: "quality:msa.methodHint.anova",
  },
  average_range: {
    label: "quality:msa.method.average_range",
    hint: "quality:msa.methodHint.average_range",
  },
};

type Form = {
  name: string;
  method: GaugeStudyMethod;
  studiedOn: string;
  operators: string[];
  parts: string;
  trials: string;
  unit: string;
  tolerance: string;
  note: string;
};

function initial(study: GaugeStudy | null): Form {
  return {
    name: study?.name ?? "",
    method: study?.method ?? "anova",
    studiedOn: study?.studiedOn ?? localDay(),
    operators: study?.operators ?? ["A", "B", "C"],
    parts: String(study?.partCount ?? 10),
    trials: String(study?.trialCount ?? 3),
    unit: study?.unit ?? "",
    tolerance: study?.tolerance != null ? String(study.tolerance) : "",
    note: study?.note ?? "",
  };
}

const whole = (text: string, [min, max]: readonly [number, number]) => {
  const value = Number(text);
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
};

export function GaugeStudySetupDialog({
  workspaceId,
  registerItemId,
  study,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  registerItemId: string;
  /** The study to change; null starts a new one. */
  study: GaugeStudy | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (study: GaugeStudy) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const create = useCreateGaugeStudy(workspaceId, registerItemId);
  const update = useUpdateGaugeStudy(
    workspaceId,
    registerItemId,
    study?.id ?? "",
  );
  const [form, setForm] = useState<Form>(() => initial(study));
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initial(study));
      setError(null);
    }
  }
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const names = form.operators.map((name) => name.trim());
  const parts = whole(form.parts, STUDY_LIMITS.parts);
  const trials = whole(form.trials, STUDY_LIMITS.trials);
  const duplicate =
    new Set(names.map((name) => name.toLowerCase())).size !== names.length;
  const tooBigForRange =
    form.method === "average_range" &&
    parts !== null &&
    trials !== null &&
    !averageRangeFits(names.length, parts, trials);
  const tolerance =
    form.tolerance.trim() === "" ? null : Number(form.tolerance);
  const valid =
    form.name.trim() !== "" &&
    names.every(Boolean) &&
    names.length >= STUDY_LIMITS.operators[0] &&
    !duplicate &&
    parts !== null &&
    trials !== null &&
    !tooBigForRange &&
    (tolerance === null || (Number.isFinite(tolerance) && tolerance > 0));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid || parts === null || trials === null) return;
    setError(null);
    const body = {
      name: form.name.trim(),
      method: form.method,
      studiedOn: form.studiedOn,
      operators: names,
      partCount: parts,
      trialCount: trials,
      unit: form.unit.trim() || null,
      tolerance,
      note: form.note.trim() || null,
    };
    try {
      const saved = study
        ? await update.mutateAsync(body)
        : await create.mutateAsync(body);
      toast.success(study ? t("quality:msa.saved") : t("quality:msa.started"));
      onOpenChange(false);
      onSaved?.(saved);
    } catch (caught) {
      setError(errorText(caught, t("quality:msa.saveError")));
    }
  };

  const methods: GaugeStudyMethod[] = ["anova", "average_range"];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {study ? t("quality:msa.editTitle") : t("quality:msa.newTitle")}
            </DialogTitle>
            <DialogDescription>
              {study
                ? t("quality:msa.editDescription")
                : t("quality:msa.newDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <div className="space-y-1.5">
                <Label htmlFor={id("name")}>{t("quality:msa.name")}</Label>
                <Input
                  id={id("name")}
                  required
                  maxLength={100}
                  placeholder={t("quality:msa.namePlaceholder")}
                  value={form.name}
                  onChange={(event) => set("name", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("day")}>{t("quality:msa.studiedOn")}</Label>
                <Input
                  id={id("day")}
                  type="date"
                  required
                  value={form.studiedOn}
                  onChange={(event) => set("studiedOn", event.target.value)}
                />
              </div>
            </div>
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 font-medium text-base/4.5 sm:text-sm/4">
                {t("quality:msa.methodLabel")}
              </legend>
              <RadioGroup
                value={form.method}
                onValueChange={(value) =>
                  set(
                    "method",
                    value === "average_range" ? "average_range" : "anova",
                  )
                }
                className="gap-2"
              >
                {methods.map((value) => (
                  // biome-ignore lint/a11y/noLabelWithoutControl: the radio is inside
                  <label
                    key={value}
                    className="flex items-start gap-2 text-base sm:text-sm"
                  >
                    <Radio value={value} className="mt-0.5" />
                    <span className="flex min-w-0 flex-col">
                      <span>{t(METHOD_KEYS[value].label)}</span>
                      <span className="text-muted-foreground text-xs">
                        {t(METHOD_KEYS[value].hint)}
                      </span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            </fieldset>
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 font-medium text-base/4.5 sm:text-sm/4">
                {t("quality:msa.operators")}
              </legend>
              <div className="flex flex-wrap gap-2">
                {form.operators.map((name, index) => (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: names change while typed
                    key={index}
                    className="flex w-[calc(50%-0.25rem)] items-center gap-1 sm:w-40"
                  >
                    <Input
                      aria-label={t("quality:msa.operatorPlaceholder", {
                        n: index + 1,
                      })}
                      placeholder={t("quality:msa.operatorPlaceholder", {
                        n: index + 1,
                      })}
                      maxLength={60}
                      value={name}
                      onChange={(event) =>
                        set(
                          "operators",
                          form.operators.map((entry, at) =>
                            at === index ? event.target.value : entry,
                          ),
                        )
                      }
                    />
                    {form.operators.length > STUDY_LIMITS.operators[0] && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("quality:msa.removeOperator", {
                          name: name.trim() || index + 1,
                        })}
                        onClick={() =>
                          set(
                            "operators",
                            form.operators.filter((_, at) => at !== index),
                          )
                        }
                      >
                        <X aria-hidden />
                      </Button>
                    )}
                  </div>
                ))}
                {form.operators.length < STUDY_LIMITS.operators[1] && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1"
                    onClick={() => set("operators", [...form.operators, ""])}
                  >
                    <Plus aria-hidden className="size-3.5" />
                    {t("quality:msa.addOperator")}
                  </Button>
                )}
              </div>
              <p
                className={
                  duplicate
                    ? "text-destructive-foreground text-xs"
                    : "text-muted-foreground text-xs"
                }
              >
                {duplicate
                  ? t("quality:msa.operatorsDuplicate")
                  : t("quality:msa.operatorsHint")}
              </p>
            </fieldset>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor={id("parts")}>{t("quality:msa.parts")}</Label>
                <Input
                  id={id("parts")}
                  type="number"
                  inputMode="numeric"
                  min={STUDY_LIMITS.parts[0]}
                  max={STUDY_LIMITS.parts[1]}
                  step={1}
                  required
                  value={form.parts}
                  onChange={(event) => set("parts", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("trials")}>{t("quality:msa.trials")}</Label>
                <Input
                  id={id("trials")}
                  type="number"
                  inputMode="numeric"
                  min={STUDY_LIMITS.trials[0]}
                  max={STUDY_LIMITS.trials[1]}
                  step={1}
                  required
                  value={form.trials}
                  onChange={(event) => set("trials", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("unit")}>{t("quality:msa.unit")}</Label>
                <Input
                  id={id("unit")}
                  maxLength={20}
                  value={form.unit}
                  onChange={(event) => set("unit", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("tolerance")}>
                  {t("quality:msa.tolerance")}
                </Label>
                <Input
                  id={id("tolerance")}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={form.tolerance}
                  aria-describedby={id("tolerance-hint")}
                  onChange={(event) => set("tolerance", event.target.value)}
                />
              </div>
            </div>
            <p
              id={id("tolerance-hint")}
              className="text-muted-foreground text-xs"
            >
              {t("quality:msa.toleranceHint")}
            </p>
            {tooBigForRange && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {t("quality:msa.averageRangeSize")}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={id("note")}>{t("quality:msa.note")}</Label>
              <Textarea
                id={id("note")}
                maxLength={2000}
                value={form.note}
                onChange={(event) => set("note", event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!valid}
              loading={create.isPending || update.isPending}
            >
              {study ? t("quality:msa.save") : t("quality:msa.start")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
