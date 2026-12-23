import { CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  OptionSelect,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type {
  Answers,
  ConfiguratorFamily,
  ConfiguratorParameter,
  ConfiguratorPreview,
  ItemConfiguration,
} from "@/fetchers/configurator/configurator";
import { typedDecimal } from "@/lib/typed-decimal";

// Pieces the configurator screens share: the answer form (one input per
// question, narrowed by the allowed values the rules give), the result of a
// set of answers, and labels.

/** What the form holds: numbers as typed text, yes/no as booleans. */
export type AnswerDraft = Record<string, string | boolean>;

/** The questions' defaults, as the form starts. */
export function initialAnswers(
  parameters: readonly ConfiguratorParameter[],
  from?: Record<string, string | number | boolean> | null,
): AnswerDraft {
  const draft: AnswerDraft = {};
  for (const parameter of parameters) {
    const given = from?.[parameter.key];
    if (parameter.type === "boolean") {
      draft[parameter.key] =
        typeof given === "boolean"
          ? given
          : ["yes", "true"].includes(
              (parameter.defaultValue ?? "").toLowerCase(),
            );
    } else {
      draft[parameter.key] =
        given === undefined || given === null
          ? (parameter.defaultValue ?? "")
          : String(given);
    }
  }
  return draft;
}

/** The answers the API takes: numbers as numbers, empty as null. */
export function toAnswers(
  parameters: readonly ConfiguratorParameter[],
  draft: AnswerDraft,
): Answers {
  const answers: Answers = {};
  for (const parameter of parameters) {
    const value = draft[parameter.key];
    if (parameter.type === "boolean") {
      answers[parameter.key] = value === true;
    } else if (typeof value !== "string" || value.trim() === "") {
      answers[parameter.key] = null;
    } else if (parameter.type === "number") {
      const typed = typedDecimal(value);
      const number = Number(typed);
      answers[parameter.key] = Number.isFinite(number) ? number : typed;
    } else {
      answers[parameter.key] = value;
    }
  }
  return answers;
}

export function useParameterTypeLabel() {
  const { t } = useTranslation();
  return (type: ConfiguratorParameter["type"]) =>
    ({
      number: t("configurator:parameters.types.number"),
      choice: t("configurator:parameters.types.choice"),
      boolean: t("configurator:parameters.types.boolean"),
    })[type];
}

export function useRuleKindLabel() {
  const { t } = useTranslation();
  return (kind: ConfiguratorFamily["rules"][number]["kind"]) =>
    ({
      line: t("configurator:rules.kinds.line"),
      operation: t("configurator:rules.kinds.operation"),
      price: t("configurator:rules.kinds.price"),
      allowed: t("configurator:rules.kinds.allowed"),
    })[kind];
}

/** The name of a rule expression (when, quantity, amount, setup, run, min, max). */
export function useRuleFieldLabel() {
  const { t } = useTranslation();
  const labels: Record<string, string> = {
    when: t("configurator:rules.fields.when"),
    quantity: t("configurator:rules.fields.quantity"),
    amount: t("configurator:rules.fields.amount"),
    setup: t("configurator:rules.fields.setup"),
    run: t("configurator:rules.fields.run"),
    min: t("configurator:rules.fields.min"),
    max: t("configurator:rules.fields.max"),
  };
  return (key: string) => labels[key] ?? key;
}

/** One input per question, grouped as the family groups them. */
export function AnswerForm({
  idPrefix,
  family,
  allowed,
  draft,
  onChange,
  disabled,
}: {
  idPrefix: string;
  family: Pick<ConfiguratorFamily, "parameters" | "groups">;
  allowed?: ConfiguratorPreview["allowed"];
  draft: AnswerDraft;
  onChange: (next: AnswerDraft) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  if (family.parameters.length === 0) {
    return <SectionEmpty>{t("configurator:answers.noQuestions")}</SectionEmpty>;
  }
  const groups = [
    ...family.groups.map((group) => ({
      id: group.id as string | null,
      name: group.name as string | null,
    })),
    {
      id: null,
      name: family.groups.length ? t("configurator:groups.other") : null,
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => {
        const questions = family.parameters.filter(
          (parameter) =>
            (parameter.groupId ?? null) === group.id ||
            (group.id === null &&
              !family.groups.some((g) => g.id === parameter.groupId)),
        );
        if (questions.length === 0) return null;
        return (
          <fieldset
            key={group.id ?? "none"}
            className="flex min-w-0 flex-col gap-3"
          >
            {group.name && (
              <legend className="mb-1 font-medium text-muted-foreground text-xs">
                {group.name}
              </legend>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {questions.map((parameter) => (
                <Question
                  key={parameter.id}
                  id={`${idPrefix}-${parameter.key}`}
                  parameter={parameter}
                  allowed={allowed?.find(
                    (entry) => entry.key === parameter.key,
                  )}
                  value={draft[parameter.key]}
                  disabled={disabled}
                  onChange={(value) =>
                    onChange({ ...draft, [parameter.key]: value })
                  }
                />
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

function Question({
  id,
  parameter,
  allowed,
  value,
  onChange,
  disabled,
}: {
  id: string;
  parameter: ConfiguratorParameter;
  allowed?: ConfiguratorPreview["allowed"][number];
  value: string | boolean | undefined;
  onChange: (value: string | boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const min =
    allowed?.min ?? (parameter.min === null ? null : Number(parameter.min));
  const max =
    allowed?.max ?? (parameter.max === null ? null : Number(parameter.max));
  const options = allowed?.options ?? parameter.options;
  const range =
    min !== null && max !== null
      ? t("configurator:answers.between", { min, max })
      : min !== null
        ? t("configurator:answers.atLeast", { min })
        : max !== null
          ? t("configurator:answers.atMost", { max })
          : null;
  if (parameter.type === "boolean") {
    return (
      <div className="flex min-h-9 items-center justify-between gap-3 rounded-md border border-border px-3 py-1.5 sm:col-span-1">
        <Label htmlFor={id} className="min-w-0">
          {parameter.label}
        </Label>
        <Switch
          id={id}
          checked={value === true}
          disabled={disabled}
          onCheckedChange={(checked) => onChange(checked === true)}
        />
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>
        {parameter.label}
        {parameter.unit && (
          <span className="font-normal text-muted-foreground">
            {" "}
            ({parameter.unit})
          </span>
        )}
      </Label>
      {parameter.type === "choice" ? (
        <OptionSelect
          id={id}
          value={typeof value === "string" && value ? value : null}
          disabled={disabled}
          noneLabel={t("configurator:answers.choose")}
          onChange={(next) => onChange(next ?? "")}
          options={options.map((option) => ({ value: option, label: option }))}
        />
      ) : (
        <Input
          id={id}
          inputMode="decimal"
          disabled={disabled}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {(range || parameter.help) && (
        <p className="text-muted-foreground text-xs">
          {[range, parameter.help].filter(Boolean).join(" · ")}
        </p>
      )}
    </div>
  );
}

/** What the answers give: problems first, then the BOM, steps and price. */
export function ConfigurationResult({
  result,
}: {
  result: Pick<
    ConfiguratorPreview,
    "problems" | "bom" | "routing" | "summary"
  > &
    Partial<Pick<ConfiguratorPreview, "leftOut" | "operationsLeftOut">> & {
      priceAdjustment: string | null;
      currency: string;
    };
}) {
  const { t } = useTranslation();
  return (
    <div className="@container flex min-w-0 flex-col gap-3 text-sm">
      {result.problems.length > 0 && (
        <ul
          role="alert"
          className="flex flex-col gap-1 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2"
        >
          {result.problems.map((problem) => (
            <li
              key={`${problem.key}-${problem.ruleId}-${problem.message}`}
              className="flex items-start gap-1.5 text-destructive-foreground"
            >
              <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 break-words">{problem.message}</span>
            </li>
          ))}
        </ul>
      )}
      {result.summary && (
        <p className="break-words font-medium">{result.summary}</p>
      )}
      <div className="grid gap-3 @lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="font-medium text-muted-foreground text-xs">
            {t("configurator:result.bom")}
          </h3>
          {result.bom.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              {t("configurator:result.noLines")}
            </p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-md border border-border">
              {result.bom.map((line) => (
                <li
                  key={`${line.componentItemId}-${line.operationName}`}
                  className="flex flex-wrap items-center justify-between gap-x-2 px-2.5 py-1.5"
                >
                  <span className="min-w-0 break-words">
                    <span className="font-mono text-xs">{line.number}</span>{" "}
                    {line.name}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {line.quantity} {line.unitCode ?? ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {result.leftOut && result.leftOut.length > 0 && (
            <p className="text-muted-foreground text-xs">
              {t("configurator:result.leftOut", {
                names: result.leftOut.map((line) => line.number).join(", "),
              })}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="font-medium text-muted-foreground text-xs">
            {t("configurator:result.routing")}
          </h3>
          {result.routing.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              {t("configurator:result.noSteps")}
            </p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-md border border-border">
              {result.routing.map((step) => (
                <li
                  key={step.methodOperationId}
                  className="flex flex-wrap items-center justify-between gap-x-2 px-2.5 py-1.5"
                >
                  <span className="min-w-0 break-words">{step.name}</span>
                  <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                    {t("configurator:result.minutes", {
                      setup: step.setupMinutes,
                      run: step.runMinutes,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {result.operationsLeftOut && result.operationsLeftOut.length > 0 && (
            <p className="text-muted-foreground text-xs">
              {t("configurator:result.stepsLeftOut", {
                names: result.operationsLeftOut.join(", "),
              })}
            </p>
          )}
        </div>
      </div>
      {result.priceAdjustment !== null && (
        <p className="text-sm">
          {t("configurator:result.price", {
            amount: result.priceAdjustment,
            currency: result.currency,
          })}
        </p>
      )}
    </div>
  );
}

/** The answers of a saved configuration, in the questions' order. */
export function ConfigurationSummary({
  configuration,
}: {
  configuration: ItemConfiguration;
}) {
  return (
    <p className="min-w-0 break-words font-medium text-sm">
      {configuration.summary}
    </p>
  );
}
