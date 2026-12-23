import { useTranslation } from "react-i18next";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useItemMethod,
  useItemMethods,
} from "@/hooks/queries/item-method/use-item-methods";

const NONE = "none";

/** An operation of the item's active method (its draft when none is active). */
export function OperationSelect({
  workspaceId,
  itemId,
  value,
  onChange,
  noneLabel,
  id,
  disabled = false,
}: {
  workspaceId: string;
  itemId: string | null;
  value: string | null;
  onChange: (operationId: string | null) => void;
  /** The first choice, for no operation. */
  noneLabel: string;
  id?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const methods = useItemMethods(workspaceId, itemId ?? "", Boolean(itemId));
  const all = methods.data?.methods ?? [];
  const method =
    all.find((entry) => entry.status === "active") ??
    all.find((entry) => entry.status === "draft") ??
    null;
  const detail = useItemMethod(workspaceId, method?.id ?? null);
  const operations = detail.data?.operations ?? [];
  const chosen = operations.find((op) => op.id === value);
  const name = (op: { position: number; name: string }) =>
    `${op.position + 1}. ${op.name}`;
  return (
    <Select
      value={value ?? NONE}
      disabled={disabled || operations.length === 0}
      onValueChange={(next) =>
        onChange(next && next !== NONE ? String(next) : null)
      }
    >
      <SelectTrigger id={id}>
        <SelectValue>
          {chosen
            ? name(chosen)
            : itemId && methods.isSuccess && !method
              ? t("quality:plans.target.noOperations")
              : noneLabel}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{noneLabel}</SelectItem>
        {operations.map((op) => (
          <SelectItem key={op.id} value={op.id}>
            {name(op)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
