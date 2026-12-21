import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  type ConfiguratorFamily,
  type ConfiguratorParameter,
  saveParameter,
} from "@/fetchers/configurator/configurator";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import { typedDecimal } from "@/lib/typed-decimal";
import { useParameterTypeLabel } from "./configurator-ui";

/** "Length (mm)" → "length_mm": a key rules can call. */
export function keyFromLabel(label: string) {
  const key = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .replace(/ß/g, "ss")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/^[^a-z]+/, "")
    .replace(/_+$/, "")
    .slice(0, 40);
  return key;
}

/** Adds or changes one question of a configurable item. */
export function ParameterDialog({
  workspaceId,
  itemId,
  family,
  parameter,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  itemId: string;
  family: ConfiguratorFamily;
  parameter: ConfiguratorParameter | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const typeLabel = useParameterTypeLabel();
  const write = useEngineeringWrite(workspaceId);
  const [label, setLabel] = useState(parameter?.label ?? "");
  const [key, setKey] = useState(parameter?.key ?? "");
  const [keyTouched, setKeyTouched] = useState(Boolean(parameter));
  const [type, setType] = useState<ConfiguratorParameter["type"]>(
    parameter?.type ?? "number",
  );
  const [options, setOptions] = useState(parameter?.options.join("\n") ?? "");
  const [help, setHelp] = useState(parameter?.help ?? "");
  const [unit, setUnit] = useState(parameter?.unit ?? "");
  const [min, setMin] = useState(parameter?.min ?? "");
  const [max, setMax] = useState(parameter?.max ?? "");
  const [defaultValue, setDefaultValue] = useState(
    parameter?.defaultValue ?? "",
  );
  const [required, setRequired] = useState(parameter?.required ?? true);
  const [groupId, setGroupId] = useState<string | null>(
    parameter?.groupId ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const field = (name: string) => `${id}-${name}`;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    write.mutate(
      () =>
        saveParameter(itemId, {
          ...(parameter ? { parameterId: parameter.id } : {}),
          label: label.trim(),
          key: (keyTouched ? key : keyFromLabel(label)).trim(),
          type,
          groupId,
          options:
            type === "choice"
              ? options
                  .split("\n")
                  .map((option) => option.trim())
                  .filter(Boolean)
              : [],
          unit: type === "number" ? unit.trim() || null : null,
          min: type === "number" ? typedDecimal(min) || null : null,
          max: type === "number" ? typedDecimal(max) || null : null,
          defaultValue:
            (type === "number"
              ? typedDecimal(defaultValue)
              : defaultValue.trim()) || null,
          help: help.trim() || null,
          required,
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
              {parameter
                ? t("configurator:parameters.editTitle")
                : t("configurator:parameters.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("configurator:parameters.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={field("label")}>
                  {t("configurator:parameters.label")}
                </Label>
                <Input
                  id={field("label")}
                  required
                  maxLength={120}
                  value={label}
                  placeholder={t("configurator:parameters.labelPlaceholder")}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={field("key")}>
                  {t("configurator:parameters.key")}
                </Label>
                <Input
                  id={field("key")}
                  className="font-mono"
                  maxLength={40}
                  value={keyTouched ? key : keyFromLabel(label)}
                  onChange={(event) => {
                    setKeyTouched(true);
                    setKey(event.target.value);
                  }}
                />
                <p className="text-muted-foreground text-xs">
                  {t("configurator:parameters.keyHint")}
                </p>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={field("type")}>
                  {t("configurator:parameters.type")}
                </Label>
                <OptionSelect
                  id={field("type")}
                  value={type}
                  onChange={(value) =>
                    value && setType(value as ConfiguratorParameter["type"])
                  }
                  options={(["number", "choice", "boolean"] as const).map(
                    (value) => ({
                      value,
                      label: typeLabel(value),
                    }),
                  )}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={field("group")}>
                  {t("configurator:parameters.group")}
                </Label>
                <OptionSelect
                  id={field("group")}
                  value={groupId}
                  onChange={setGroupId}
                  noneLabel={t("configurator:parameters.noGroup")}
                  options={family.groups.map((group) => ({
                    value: group.id,
                    label: group.name,
                  }))}
                />
              </div>
            </div>
            {type === "choice" && (
              <div className="space-y-1.5">
                <Label htmlFor={field("options")}>
                  {t("configurator:parameters.options")}
                </Label>
                <Textarea
                  id={field("options")}
                  rows={4}
                  value={options}
                  onChange={(event) => setOptions(event.target.value)}
                />
                <p className="text-muted-foreground text-xs">
                  {t("configurator:parameters.optionsHint")}
                </p>
              </div>
            )}
            {type === "number" && (
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor={field("min")}>
                    {t("configurator:parameters.min")}
                  </Label>
                  <Input
                    id={field("min")}
                    inputMode="decimal"
                    value={min}
                    onChange={(event) => setMin(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={field("max")}>
                    {t("configurator:parameters.max")}
                  </Label>
                  <Input
                    id={field("max")}
                    inputMode="decimal"
                    value={max}
                    onChange={(event) => setMax(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={field("unit")}>
                    {t("configurator:parameters.unit")}
                  </Label>
                  <Input
                    id={field("unit")}
                    maxLength={20}
                    value={unit}
                    onChange={(event) => setUnit(event.target.value)}
                  />
                </div>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={field("default")}>
                  {t("configurator:parameters.defaultValue")}
                </Label>
                <Input
                  id={field("default")}
                  maxLength={120}
                  value={defaultValue}
                  placeholder={
                    type === "boolean"
                      ? t("configurator:parameters.yesNo")
                      : undefined
                  }
                  onChange={(event) => setDefaultValue(event.target.value)}
                />
              </div>
              <div className="flex items-end">
                <label
                  htmlFor={field("required")}
                  className="flex min-h-9 items-center gap-2 text-sm"
                >
                  <Switch
                    id={field("required")}
                    checked={required}
                    onCheckedChange={(checked) => setRequired(checked === true)}
                  />
                  {t("configurator:parameters.required")}
                </label>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={field("help")}>
                {t("configurator:parameters.help")}
              </Label>
              <Input
                id={field("help")}
                maxLength={500}
                value={help}
                onChange={(event) => setHelp(event.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                {t("configurator:parameters.helpHint")}
              </p>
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
