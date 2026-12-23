import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import type { ItemDetail } from "@/fetchers/item/item";
import { useRenumberItem } from "@/hooks/mutations/item/use-item-mutations";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { useItemErrorText } from "./item-problems";

/** Most characters a part number may have, as the API takes it. */
export const MAX_ITEM_NUMBER = 64;

/** A new part number for the item and every revision of it. */
export function ItemRenumberDialog({
  workspaceId,
  item,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  item: ItemDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const errorText = useItemErrorText();
  const renumber = useRenumberItem(workspaceId, item.id);
  const [number, setNumber] = useState(item.number);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setNumber(item.number);
    setError(null);
  }, [open]);

  const next = number.trim();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("items:renumber.title", { number: item.number })}
      description={t("items:renumber.description")}
      submitLabel={t("items:renumber.submit")}
      submitDisabled={!next || next === item.number}
      pending={renumber.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        renumber.mutate(next, {
          onSuccess: (saved) => {
            toast.success(t("items:renumber.done", { number: saved.number }));
            onOpenChange(false);
          },
          onError: (caught) =>
            setError(
              // The API's sentence for a number in use, in the reader's words.
              caught instanceof HttpError &&
                caught.status === 409 &&
                caught.message.includes("already uses this number")
                ? t("items:renumber.taken", { number: next })
                : errorText(caught),
            ),
        });
      }}
    >
      <FormField id={`${id}-number`} label={t("items:renumber.number")}>
        <Input
          id={`${id}-number`}
          value={number}
          maxLength={MAX_ITEM_NUMBER}
          autoComplete="off"
          className="font-mono"
          onChange={(event) => setNumber(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
