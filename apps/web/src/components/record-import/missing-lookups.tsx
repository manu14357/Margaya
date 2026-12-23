import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

export type MissingLookup = {
  kind: "category" | "unit" | "customer" | "supplier";
  value: string;
  rows: number;
  allowed: boolean;
};

/** Names listed by kind; the rest are counted. */
const LISTED = 6;

/**
 * Names a file uses that don't exist yet, by kind, and the choice to make
 * them while importing. Only kinds the person may create can be made; a
 * new choice needs a new check.
 */
export function MissingLookups({
  missing,
  createMissing,
  onCreateMissingChange,
}: {
  missing: readonly MissingLookup[];
  createMissing: boolean;
  onCreateMissingChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (missing.length === 0) return null;
  const kinds = [...new Set(missing.map((entry) => entry.kind))];
  const label = {
    category: t("setupChecklist:import.missing.kinds.category"),
    unit: t("setupChecklist:import.missing.kinds.unit"),
    customer: t("setupChecklist:import.missing.kinds.customer"),
    supplier: t("setupChecklist:import.missing.kinds.supplier"),
  };
  const allowed = missing.some((entry) => entry.allowed);
  const refused = kinds.filter((kind) =>
    missing.some((entry) => entry.kind === kind && !entry.allowed),
  );
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm">
      <p className="font-medium">{t("setupChecklist:import.missing.title")}</p>
      <ul className="space-y-1 text-xs">
        {kinds.map((kind) => {
          const names = missing.filter((entry) => entry.kind === kind);
          const shown = names.slice(0, LISTED).map((entry) => entry.value);
          return (
            <li key={kind} className="break-words">
              <span className="font-medium">{label[kind]}: </span>
              {shown.join(", ")}
              {names.length > LISTED &&
                ` ${t("setupChecklist:import.missing.more", {
                  count: names.length - LISTED,
                })}`}
            </li>
          );
        })}
      </ul>
      {allowed && (
        <div className="flex items-start gap-2">
          <Checkbox
            id={id}
            className="mt-0.5"
            checked={createMissing}
            onCheckedChange={(value) => onCreateMissingChange(value === true)}
          />
          <Label htmlFor={id} className="font-normal text-xs leading-snug">
            {t("setupChecklist:import.missing.create")}
          </Label>
        </div>
      )}
      {refused.length > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("setupChecklist:import.missing.notAllowed", {
            kinds: refused.map((kind) => label[kind]).join(", "),
          })}
        </p>
      )}
    </div>
  );
}
