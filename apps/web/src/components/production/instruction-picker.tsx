import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type FieldProps,
  SearchSelect,
  stateOf,
} from "@/components/inventory/pickers";
import {
  useInstruction,
  useInstructions,
} from "@/hooks/queries/production/use-instructions";

export type InstructionOption = { id: string; number: string; name: string };

/**
 * One published work instruction. Holds its id; the picker looks the label
 * up itself, also for one that was archived since.
 */
export function InstructionPicker({
  workspaceId,
  value,
  onChange,
  noneLabel,
  ...field
}: FieldProps & {
  workspaceId: string;
  value: string | null;
  onChange: (
    instructionId: string | null,
    instruction: InstructionOption | null,
  ) => void;
  /** Offers "none" first; "No instruction" unless you name it. */
  noneLabel?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useInstructions(
    workspaceId,
    { status: "published", ...(q ? { q } : {}) },
    { enabled: open },
  );
  const options: InstructionOption[] =
    list.data?.pages.flatMap((page) => page.instructions) ?? [];
  const inList = options.find((option) => option.id === value);
  const { data: chosen } = useInstruction(workspaceId, inList ? null : value);
  return (
    <SearchSelect<InstructionOption>
      {...field}
      value={value}
      chosen={inList ?? chosen ?? null}
      options={options}
      state={stateOf(list)}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={(option) => onChange(option?.id ?? null, option)}
      text={(option) => `${option.number} · ${option.name}`}
      placeholder={t("production:instructions.picker.placeholder")}
      searchLabel={t("production:instructions.picker.search")}
      emptyText={t("production:instructions.picker.empty")}
      noneLabel={noneLabel ?? t("production:instructions.picker.none")}
      row={(option) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{option.name}</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground">
            {option.number}
          </span>
        </span>
      )}
    />
  );
}
