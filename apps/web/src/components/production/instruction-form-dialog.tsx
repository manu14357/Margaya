import { useDeferredValue, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SearchSelect, stateOf } from "@/components/inventory/pickers";
import { errorText } from "@/components/maintenance/maintenance-common";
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
import { Textarea } from "@/components/ui/textarea";
import type {
  Instruction,
  InstructionInput,
} from "@/fetchers/production/instructions";
import { useItemPicker } from "@/hooks/queries/item-method/use-item-methods";
import { toast } from "@/lib/toast";

export type ItemOption = { id: string; number: string; name: string };

/** The item an instruction is about; any kind of item, or none. */
export function ItemField({
  id,
  workspaceId,
  value,
  onChange,
}: {
  id: string;
  workspaceId: string;
  value: ItemOption | null;
  onChange: (item: ItemOption | null) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useItemPicker(workspaceId, q ? { q } : {}, open);
  return (
    <SearchSelect<ItemOption>
      id={id}
      value={value?.id ?? null}
      chosen={value}
      options={list.data?.items ?? []}
      state={stateOf(list)}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={onChange}
      text={(item) => `${item.number} · ${item.name}`}
      placeholder={t("production:instructions.form.itemPlaceholder")}
      searchLabel={t("production:instructions.form.itemSearch")}
      emptyText={t("production:instructions.form.itemEmpty")}
      noneLabel={t("production:instructions.form.itemNone")}
      row={(item) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{item.name}</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground">
            {item.number}
          </span>
        </span>
      )}
    />
  );
}

/** The name, short description and item; used to add one and to change it. */
export function InstructionFormDialog({
  workspaceId,
  instruction,
  open,
  onOpenChange,
  pending,
  onSubmit,
}: {
  workspaceId: string;
  /** Left out when adding. */
  instruction?: Instruction;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  /** Rejects when it couldn't be saved: the dialog stays open. */
  onSubmit: (input: InstructionInput) => Promise<unknown>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {/* Mounted with the dialog: it always opens with what is saved. */}
        <InstructionForm
          workspaceId={workspaceId}
          instruction={instruction}
          pending={pending}
          onClose={() => onOpenChange(false)}
          onSubmit={onSubmit}
        />
      </DialogContent>
    </Dialog>
  );
}

function InstructionForm({
  workspaceId,
  instruction,
  pending,
  onClose,
  onSubmit,
}: {
  workspaceId: string;
  instruction?: Instruction;
  pending: boolean;
  onClose: () => void;
  onSubmit: (input: InstructionInput) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState(instruction?.name ?? "");
  const [description, setDescription] = useState(
    instruction?.description ?? "",
  );
  const [item, setItem] = useState<ItemOption | null>(
    instruction?.item ?? null,
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      await onSubmit({
        name: name.trim(),
        description: description.trim() || null,
        itemId: item?.id ?? null,
      });
      onClose();
    } catch (caught) {
      toast.error(
        errorText(caught, t("production:instructions.form.saveFailed")),
      );
    }
  };

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>
          {instruction
            ? t("production:instructions.form.editTitle")
            : t("production:instructions.form.createTitle")}
        </DialogTitle>
        {!instruction && (
          <DialogDescription>
            {t("production:instructions.form.description")}
          </DialogDescription>
        )}
      </DialogHeader>
      <DialogPanel className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-name`}>
            {t("production:instructions.form.name")}
          </Label>
          <Input
            id={`${id}-name`}
            required
            autoFocus
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-description`}>
            {t("production:instructions.form.summary")}
          </Label>
          <Textarea
            id={`${id}-description`}
            maxLength={2000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-item`}>
            {t("production:instructions.form.item")}
          </Label>
          <ItemField
            id={`${id}-item`}
            workspaceId={workspaceId}
            value={item}
            onChange={setItem}
          />
          <p className="text-muted-foreground text-xs">
            {t("production:instructions.form.itemHint")}
          </p>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t("production:instructions.form.cancel")}
        </Button>
        <Button type="submit" loading={pending} disabled={!name.trim()}>
          {instruction
            ? t("production:instructions.form.save")
            : t("production:instructions.form.create")}
        </Button>
      </DialogFooter>
    </form>
  );
}
