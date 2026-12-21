import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  type ConfiguratorFamily,
  type ConfiguratorRule,
  saveRule,
} from "@/fetchers/configurator/configurator";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useRuleFieldLabel, useRuleKindLabel } from "./configurator-ui";

type Kind = ConfiguratorRule["kind"];
type Field = "when" | "quantity" | "amount" | "setup" | "run" | "min" | "max";

/** The expressions each kind of rule takes, in order. */
export const RULE_FIELDS: Record<Kind, readonly Field[]> = {
  line: ["when", "quantity"],
  operation: ["when", "setup", "run"],
  price: ["when", "amount"],
  allowed: ["when", "min", "max"],
};

/**
 * Adds or changes one rule. Expressions use the questions' keys; the API
 * checks them when saved and says what is wrong.
 */
export function RuleDialog({
  workspaceId,
  itemId,
  family,
  rule,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  itemId: string;
  family: ConfiguratorFamily;
  rule: ConfiguratorRule | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const kindLabel = useRuleKindLabel();
  const { canReadSalesPrices } = useWorkspacePermission();
  const fieldLabel = useRuleFieldLabel();
  const write = useEngineeringWrite(workspaceId);
  const [kind, setKind] = useState<Kind>(rule?.kind ?? "line");
  const [label, setLabel] = useState(rule?.label ?? "");
  const [componentItemId, setComponent] = useState<string | null>(
    rule?.componentItemId ?? null,
  );
  const [operationName, setOperation] = useState<string | null>(
    rule?.operationName ?? null,
  );
  const [parameterId, setParameter] = useState<string | null>(
    rule?.parameterId ?? null,
  );
  const [expressions, setExpressions] = useState<Record<string, string>>(
    rule?.expressions ?? {},
  );
  const [options, setOptions] = useState<readonly string[]>(
    rule?.options ?? [],
  );
  const [message, setMessage] = useState(rule?.message ?? "");
  const [error, setError] = useState<string | null>(null);
  const field = (name: string) => `${id}-${name}`;
  const narrowed = family.parameters.find(
    (parameter) => parameter.id === parameterId,
  );
  const components = [
    ...new Map(
      family.lines.map((line) => [line.componentItemId, line]),
    ).values(),
  ];
  const operations = [
    ...new Set(family.operations.map((operation) => operation.name)),
  ];
  const fields = RULE_FIELDS[kind].filter(
    (name) =>
      kind !== "allowed" || narrowed?.type !== "choice" || name === "when",
  );

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const all: Field[] = [
      "when",
      "quantity",
      "amount",
      "setup",
      "run",
      "min",
      "max",
    ];
    write.mutate(
      () =>
        saveRule(itemId, {
          ...(rule ? { ruleId: rule.id } : {}),
          kind,
          label: label.trim() || null,
          componentItemId: kind === "line" ? componentItemId : null,
          operationName: kind === "operation" ? operationName : null,
          parameterId: kind === "allowed" ? parameterId : null,
          expressions: Object.fromEntries(
            all.map((name) => [
              name,
              fields.includes(name) ? expressions[name]?.trim() || null : null,
            ]),
          ),
          options:
            kind === "allowed" && narrowed?.type === "choice"
              ? narrowed.options.filter((option) => options.includes(option))
              : [],
          message: kind === "allowed" ? message.trim() || null : null,
        }),
      {
        onSuccess: () => onOpenChange(false),
        onError: (caught) =>
          setError(errorText(caught, t("configurator:errors.generic"))),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {rule
                ? t("configurator:rules.editTitle")
                : t("configurator:rules.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("configurator:rules.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={field("kind")}>
                  {t("configurator:rules.kind")}
                </Label>
                <OptionSelect
                  id={field("kind")}
                  value={kind}
                  onChange={(value) => value && setKind(value as Kind)}
                  options={(["line", "operation", "price", "allowed"] as const)
                    .filter(
                      (value) => value !== "price" || canReadSalesPrices(),
                    )
                    .map((value) => ({ value, label: kindLabel(value) }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={field("label")}>
                  {t("configurator:rules.label")}
                </Label>
                <Input
                  id={field("label")}
                  maxLength={120}
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </div>
            </div>
            {kind === "line" && (
              <div className="space-y-1.5">
                <Label htmlFor={field("component")}>
                  {t("configurator:rules.component")}
                </Label>
                <OptionSelect
                  id={field("component")}
                  value={componentItemId}
                  onChange={setComponent}
                  noneLabel={t("configurator:rules.chooseComponent")}
                  options={components.map((line) => ({
                    value: line.componentItemId,
                    label: `${line.number} ${line.name}`,
                  }))}
                />
                {components.length === 0 && (
                  <p className="text-muted-foreground text-xs">
                    {t("configurator:rules.noLines")}
                  </p>
                )}
              </div>
            )}
            {kind === "operation" && (
              <div className="space-y-1.5">
                <Label htmlFor={field("operation")}>
                  {t("configurator:rules.operation")}
                </Label>
                <OptionSelect
                  id={field("operation")}
                  value={operationName}
                  onChange={setOperation}
                  noneLabel={t("configurator:rules.chooseOperation")}
                  options={operations.map((name) => ({
                    value: name,
                    label: name,
                  }))}
                />
                {operations.length === 0 && (
                  <p className="text-muted-foreground text-xs">
                    {t("configurator:rules.noSteps")}
                  </p>
                )}
              </div>
            )}
            {kind === "allowed" && (
              <div className="space-y-1.5">
                <Label htmlFor={field("parameter")}>
                  {t("configurator:rules.parameter")}
                </Label>
                <OptionSelect
                  id={field("parameter")}
                  value={parameterId}
                  onChange={(value) => {
                    setParameter(value);
                    setOptions([]);
                  }}
                  noneLabel={t("configurator:rules.chooseParameter")}
                  options={family.parameters
                    .filter((parameter) => parameter.type !== "boolean")
                    .map((parameter) => ({
                      value: parameter.id,
                      label: parameter.label,
                    }))}
                />
              </div>
            )}
            {fields.map((name) => (
              <div key={name} className="space-y-1.5">
                <Label htmlFor={field(name)}>{fieldLabel(name)}</Label>
                <Input
                  id={field(name)}
                  className="font-mono"
                  maxLength={500}
                  value={expressions[name] ?? ""}
                  placeholder={
                    name === "when"
                      ? t("configurator:rules.whenPlaceholder")
                      : t("configurator:rules.valuePlaceholder")
                  }
                  onChange={(event) =>
                    setExpressions({
                      ...expressions,
                      [name]: event.target.value,
                    })
                  }
                />
              </div>
            ))}
            {kind === "allowed" && narrowed?.type === "choice" && (
              <fieldset>
                <legend className="mb-1.5 font-medium text-sm">
                  {t("configurator:rules.options")}
                </legend>
                <div className="grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
                  {narrowed.options.map((option) => (
                    <Label
                      key={option}
                      className="flex items-center gap-2 font-normal"
                    >
                      <Checkbox
                        checked={options.includes(option)}
                        onCheckedChange={(checked) =>
                          setOptions(
                            checked
                              ? [...options, option]
                              : options.filter((other) => other !== option),
                          )
                        }
                      />
                      <span className="min-w-0 break-words">{option}</span>
                    </Label>
                  ))}
                </div>
              </fieldset>
            )}
            {kind === "allowed" && (
              <div className="space-y-1.5">
                <Label htmlFor={field("message")}>
                  {t("configurator:rules.message")}
                </Label>
                <Input
                  id={field("message")}
                  maxLength={300}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                />
              </div>
            )}
            <p className="text-muted-foreground text-xs">
              {t("configurator:rules.help", {
                keys: family.parameters
                  .map((parameter) => parameter.key)
                  .join(", "),
              })}
            </p>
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
              {t("configurator:actions.cancel")}
            </Button>
            <Button type="submit" loading={write.isPending}>
              {t("configurator:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
