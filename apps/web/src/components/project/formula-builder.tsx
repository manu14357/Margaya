import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type CalculationError,
  DAY_UNITS,
  type DateSource,
  type DayUnit,
  dateSourceOf,
  draftDays,
  emptyDraft,
  type FormulaDraft,
  type FormulaExpression,
  type FormulaMode,
  formulaInputs,
  isCalculation,
  printCalculation,
  TASK_DATE_KEYS,
  type TaskDateKey,
} from "@/lib/custom-field/formula";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export type FormulaField = { id: string; name: string; type: string };

const MODES: ReadonlyArray<{ mode: FormulaMode; labelKey: string }> = [
  { mode: "addDays", labelKey: "settings:customFields.formula.modes.addDays" },
  {
    mode: "daysBetween",
    labelKey: "settings:customFields.formula.modes.daysBetween",
  },
  {
    mode: "calculation",
    labelKey: "settings:customFields.formula.modes.calculation",
  },
];

const TASK_DATE_LABELS: Record<TaskDateKey, string> = {
  startDate: "settings:customFields.formula.taskDates.startDate",
  dueDate: "settings:customFields.formula.taskDates.dueDate",
  createdAt: "settings:customFields.formula.taskDates.createdAt",
  completedAt: "settings:customFields.formula.taskDates.completedAt",
};

const UNIT_LABELS: Record<DayUnit, string> = {
  days: "settings:customFields.formula.units.days",
  businessDays: "settings:customFields.formula.units.businessDays",
};

/** The reason a calculation can't be saved, as copy. */
export function calculationErrorMessage(
  error: CalculationError,
  t: Translate,
): string {
  switch (error.code) {
    case "empty":
      return t("settings:customFields.formula.errors.empty");
    case "tooLong":
    case "tooComplex":
      return t("settings:customFields.formula.errors.tooComplex");
    case "unexpected":
      return t("settings:customFields.formula.errors.unexpected", {
        token: error.token,
      });
    case "unknownField":
      return t("settings:customFields.formula.errors.unknownField", {
        name: error.name,
      });
    case "unclosedField":
      return t("settings:customFields.formula.errors.unclosedField");
    case "missingParen":
      return t("settings:customFields.formula.errors.missingParen");
    case "badNumber":
      return t("settings:customFields.formula.errors.badNumber", {
        token: error.token,
      });
    case "incomplete":
      return t("settings:customFields.formula.errors.incomplete");
  }
}

function dateSourceLabel(
  source: DateSource | null,
  fields: readonly FormulaField[],
  t: Translate,
): string {
  if (!source) return t("settings:customFields.formula.chooseDate");
  if (source.startsWith("task:")) {
    return t(TASK_DATE_LABELS[source.slice(5) as TaskDateKey]);
  }
  const field = fields.find((candidate) => candidate.id === source.slice(6));
  return field?.name ?? t("settings:customFields.formula.deletedField");
}

/** A saved formula in words, for the field list and summaries. */
export function formulaSummary(
  expression: FormulaExpression,
  fields: readonly FormulaField[],
  t: Translate,
): string {
  const dateName = (node: FormulaExpression) => {
    const source = dateSourceOf(node);
    return source
      ? dateSourceLabel(source, fields, t)
      : t("settings:customFields.formula.summary.custom");
  };
  if (expression.type === "addDays" && expression.days.type === "number") {
    const count = expression.days.value;
    return expression.unit === "businessDays"
      ? t("settings:customFields.formula.summary.addBusinessDays", {
          date: dateName(expression.date),
          count,
        })
      : t("settings:customFields.formula.summary.addDays", {
          date: dateName(expression.date),
          count,
        });
  }
  if (expression.type === "daysBetween") {
    const values = {
      from: dateName(expression.from),
      to: dateName(expression.to),
    };
    return expression.unit === "businessDays"
      ? t("settings:customFields.formula.summary.businessDaysBetween", values)
      : t("settings:customFields.formula.summary.daysBetween", values);
  }
  if (isCalculation(expression)) {
    return printCalculation(expression, fields);
  }
  return t("settings:customFields.formula.summary.custom");
}

function DateSourceSelect({
  value,
  fields,
  label,
  onChange,
}: {
  value: DateSource | null;
  fields: readonly FormulaField[];
  label: string;
  onChange: (value: DateSource) => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  return (
    <div className="grid gap-1">
      <span id={labelId} className="font-medium text-muted-foreground text-xs">
        {label}
      </span>
      <Select
        value={value ?? null}
        onValueChange={(next) => {
          if (next) onChange(next as DateSource);
        }}
      >
        <SelectTrigger size="sm" aria-labelledby={labelId}>
          <SelectValue>{dateSourceLabel(value, fields, t)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {TASK_DATE_KEYS.map((key) => (
            <SelectItem key={key} value={`task:${key}`}>
              {t(TASK_DATE_LABELS[key])}
            </SelectItem>
          ))}
          {fields.map((field) => (
            <SelectItem key={field.id} value={`field:${field.id}`}>
              {field.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function UnitSelect({
  value,
  onChange,
}: {
  value: DayUnit;
  onChange: (value: DayUnit) => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  return (
    <div className="grid gap-1">
      <span id={labelId} className="font-medium text-muted-foreground text-xs">
        {t("settings:customFields.formula.unit")}
      </span>
      <Select
        value={value}
        onValueChange={(next) => {
          if (next) onChange(next as DayUnit);
        }}
      >
        <SelectTrigger size="sm" aria-labelledby={labelId}>
          <SelectValue>{t(UNIT_LABELS[value])}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {DAY_UNITS.map((unit) => (
            <SelectItem key={unit} value={unit}>
              {t(UNIT_LABELS[unit])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type FormulaBuilderProps = {
  /** The project's other fields; formulas among them are never offered. */
  fields: readonly FormulaField[];
  draft: FormulaDraft;
  onDraftChange: (draft: FormulaDraft) => void;
  /** Why the draft can't save, shown under it; null when it can. */
  error: CalculationError | null;
};

/**
 * Builds a formula without writing code: a date plus some days, the days
 * between two dates, or a calculation over number fields.
 */
export default function FormulaBuilder({
  fields,
  draft,
  onDraftChange,
  error,
}: FormulaBuilderProps) {
  const { t } = useTranslation();
  const ids = useId();
  const { numbers, dates } = formulaInputs(fields);

  return (
    <fieldset className="grid gap-3 rounded-md border border-border p-3">
      <legend className="px-1 font-medium text-sm">
        {t("settings:customFields.formula.label")}
      </legend>
      {/* biome-ignore lint/a11y/useSemanticElements: a segmented control */}
      <div
        role="group"
        aria-label={t("settings:customFields.formula.mode")}
        className="flex flex-wrap gap-1"
      >
        {MODES.map(({ mode, labelKey }) => (
          <Button
            key={mode}
            type="button"
            size="sm"
            variant={draft.mode === mode ? "secondary" : "ghost"}
            aria-pressed={draft.mode === mode}
            onClick={() => {
              if (draft.mode !== mode) onDraftChange(emptyDraft(mode));
            }}
          >
            {t(labelKey)}
          </Button>
        ))}
      </div>

      {draft.mode === "addDays" && (
        <div className="grid gap-2 sm:grid-cols-3">
          <DateSourceSelect
            value={draft.date}
            fields={dates}
            label={t("settings:customFields.formula.dateSource")}
            onChange={(date) => onDraftChange({ ...draft, date })}
          />
          <div className="grid gap-1">
            <label
              htmlFor={`${ids}-days`}
              className="font-medium text-muted-foreground text-xs"
            >
              {t("settings:customFields.formula.days")}
            </label>
            <Input
              id={`${ids}-days`}
              type="number"
              inputMode="numeric"
              step={1}
              value={draft.days}
              aria-invalid={draft.days !== "" && draftDays(draft.days) === null}
              onChange={(event) =>
                onDraftChange({ ...draft, days: event.target.value })
              }
              className="h-8"
            />
          </div>
          <UnitSelect
            value={draft.unit}
            onChange={(unit) => onDraftChange({ ...draft, unit })}
          />
        </div>
      )}

      {draft.mode === "daysBetween" && (
        <div className="grid gap-2 sm:grid-cols-3">
          <DateSourceSelect
            value={draft.from}
            fields={dates}
            label={t("settings:customFields.formula.from")}
            onChange={(from) => onDraftChange({ ...draft, from })}
          />
          <DateSourceSelect
            value={draft.to}
            fields={dates}
            label={t("settings:customFields.formula.to")}
            onChange={(to) => onDraftChange({ ...draft, to })}
          />
          <UnitSelect
            value={draft.unit}
            onChange={(unit) => onDraftChange({ ...draft, unit })}
          />
        </div>
      )}

      {draft.mode === "calculation" && (
        <div className="grid gap-1.5">
          <label
            htmlFor={`${ids}-calculation`}
            className="font-medium text-muted-foreground text-xs"
          >
            {t("settings:customFields.formula.expression")}
          </label>
          <Input
            id={`${ids}-calculation`}
            value={draft.text}
            maxLength={500}
            spellCheck={false}
            placeholder={t(
              "settings:customFields.formula.expressionPlaceholder",
            )}
            aria-invalid={Boolean(error && draft.text.trim())}
            aria-describedby={`${ids}-calculation-hint`}
            onChange={(event) =>
              onDraftChange({ ...draft, text: event.target.value })
            }
            className="h-8 font-mono"
          />
          <p
            id={`${ids}-calculation-hint`}
            className="text-muted-foreground text-xs"
          >
            {t("settings:customFields.formula.expressionHint")}
          </p>
          {numbers.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {numbers.map((field) => (
                <Button
                  key={field.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  aria-label={t("settings:customFields.formula.insertField", {
                    name: field.name,
                  })}
                  onClick={() =>
                    onDraftChange({
                      ...draft,
                      text: `${draft.text.trimEnd()}${draft.text.trim() ? " " : ""}[${field.name}]`,
                    })
                  }
                >
                  [{field.name}]
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">
              {t("settings:customFields.formula.noNumberFields")}
            </p>
          )}
        </div>
      )}

      {error &&
        !(error.code === "empty" && draft.mode === "calculation") &&
        !(error.code === "incomplete" && draft.mode !== "calculation") && (
          <p role="alert" className="text-destructive text-xs">
            {calculationErrorMessage(error, t)}
          </p>
        )}
      <p className="text-muted-foreground text-xs">
        {t("settings:customFields.formula.readOnlyHint")}
      </p>
    </fieldset>
  );
}
