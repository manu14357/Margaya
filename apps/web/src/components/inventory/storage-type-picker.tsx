import { CheckIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useStorageTypes } from "@/hooks/queries/inventory/use-stock";

/**
 * Chooses storage types from the workspace's list. A type the record
 * carries that is no longer listed still shows, so saving keeps it.
 */
export function StorageTypePicker({
  id,
  workspaceId,
  value,
  onChange,
  label,
}: {
  id: string;
  workspaceId: string;
  value: readonly string[];
  onChange: (next: string[]) => void;
  label: string;
}) {
  const { t } = useTranslation();
  const types = useStorageTypes(workspaceId);
  const listed = (types.data?.storageTypes ?? []).map((type) => type.name);
  const names = [...new Set([...listed, ...value])];

  if (types.isPending) {
    return (
      <p id={id} className="text-muted-foreground text-sm">
        {t("inventory:storageTypes.loading")}
      </p>
    );
  }
  if (types.isError) {
    return (
      <p id={id} role="alert" className="text-destructive-foreground text-sm">
        {t("inventory:storageTypes.loadFailed")}
      </p>
    );
  }
  if (names.length === 0) {
    return (
      <p id={id} className="text-muted-foreground text-sm">
        {t("inventory:storageTypes.none")}
      </p>
    );
  }
  const toggle = (name: string) =>
    onChange(
      value.includes(name)
        ? value.filter((type) => type !== name)
        : [...value, name],
    );
  return (
    <fieldset id={id} aria-label={label} className="flex flex-wrap gap-1.5">
      {names.map((name) => {
        const on = value.includes(name);
        return (
          <Button
            key={name}
            type="button"
            size="sm"
            variant={on ? "secondary" : "outline"}
            aria-pressed={on}
            onClick={() => toggle(name)}
          >
            {on && <CheckIcon aria-hidden />}
            {name}
          </Button>
        );
      })}
    </fieldset>
  );
}
