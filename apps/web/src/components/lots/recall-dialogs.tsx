import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Recall } from "@/fetchers/lots/recalls";
import type { RecallMutations } from "@/hooks/mutations/lots/use-lot-mutations";
import { toast } from "@/lib/toast";
import { useLotError } from "./lot-ui";

type DialogProps = {
  recall: Recall;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function RecallEditDialog({
  recall,
  update,
  open,
  onOpenChange,
}: DialogProps & { update: RecallMutations["update"] }) {
  const { t } = useTranslation();
  const base = useId();
  const explain = useLotError();
  const [title, setTitle] = useState(recall.title);
  const [reason, setReason] = useState(recall.reason);
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setTitle(recall.title);
    setReason(recall.reason);
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("lots:recalls.edit.title", { number: recall.number })}
      submitLabel={t("lots:page.edit.submit")}
      submitDisabled={!title.trim() || reason.trim().length < 3}
      pending={update.isPending}
      error={error}
      onSubmit={() =>
        update.mutate(
          { title: title.trim(), reason: reason.trim() },
          {
            onSuccess: () => {
              toast.success(t("lots:page.toast.saved"));
              onOpenChange(false);
            },
            onError: (caught) => setError(explain(caught)),
          },
        )
      }
    >
      <FormField id={`${base}-title`} label={t("lots:recalls.fields.title")}>
        <Input
          id={`${base}-title`}
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
        />
      </FormField>
      <FormField id={`${base}-reason`} label={t("lots:recalls.fields.reason")}>
        <Textarea
          id={`${base}-reason`}
          value={reason}
          maxLength={1000}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

export function RecallCloseDialog({
  recall,
  close,
  open,
  onOpenChange,
}: DialogProps & { close: RecallMutations["close"] }) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useLotError();
  const [release, setRelease] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setRelease(false);
    setNote("");
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("lots:recalls.close.title", { number: recall.number })}
      description={
        recall.held > 0
          ? t("lots:recalls.close.description", { count: recall.held })
          : t("lots:recalls.close.descriptionNone")
      }
      submitLabel={t("lots:recalls.close.submit")}
      pending={close.isPending}
      error={error}
      onSubmit={() =>
        close.mutate(
          { release, note: orNull(note) },
          {
            onSuccess: () => {
              toast.success(
                t("lots:recalls.toast.closed", { number: recall.number }),
              );
              onOpenChange(false);
            },
            onError: (caught) => setError(explain(caught)),
          },
        )
      }
    >
      {recall.held > 0 && (
        // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
        <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
          <Checkbox
            checked={release}
            onCheckedChange={(checked) => setRelease(checked === true)}
          />
          {t("lots:recalls.close.release")}
        </label>
      )}
      <FormField id={id} label={t("lots:recalls.close.note")}>
        <Textarea
          id={id}
          value={note}
          maxLength={1000}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
