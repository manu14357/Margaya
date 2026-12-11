import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { Textarea } from "@/components/ui/textarea";
import type { StockDocument } from "@/fetchers/inventory/documents";
import { useSubmissionKey } from "./count-errors";
import { FormField } from "./document-fields";
import { useStockPosting } from "./use-stock-posting";

// The frame of a step that asks something before a stock document moves on.

export type StepProps = {
  workspaceId: string;
  document: StockDocument;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * A step's error, its posting (with the warnings dialog) and a key for what is
 * sent, so a repeated send posts once and a changed one posts what it says.
 */
export function useStep(
  workspaceId: string,
  open: boolean,
  onOpenChange: (open: boolean) => void,
) {
  const { run, pending, dialog } = useStockPosting(workspaceId);
  const [error, setError] = useState<string | null>(null);
  const { keyFor, settle } = useSubmissionKey();
  useEffect(() => {
    if (!open) return;
    setError(null);
    settle();
  }, [open, settle]);
  return {
    error,
    keyFor,
    pending,
    dialog,
    send: (
      request: (acknowledgedWarnings: string[]) => Promise<unknown>,
      onDone: () => void,
    ) => {
      setError(null);
      void run(request, {
        onDone,
        onError: setError,
        onChanged: () => onOpenChange(false),
      });
    },
  };
}

/** Title, fields, error, then Cancel and the step itself. */
export function StepDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  destructive,
  ready = true,
  step,
  onSubmit,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  submitLabel: string;
  destructive?: boolean;
  ready?: boolean;
  step: ReturnType<typeof useStep>;
  onSubmit: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && !step.pending) onSubmit();
            }}
          >
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              {children}
              {step.error && (
                <p role="alert" className="text-destructive-foreground text-sm">
                  {step.error}
                </p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
              >
                {t("inventory:documents.cancel")}
              </Button>
              <Button
                type="submit"
                variant={destructive ? "destructive" : "default"}
                disabled={!ready}
                loading={step.pending}
              >
                {submitLabel}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {step.dialog}
    </>
  );
}

/** The day a movement counts for; left empty, today. */
export function PostingDateField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <FormField
      id={id}
      label={t("inventory:documents.post.date")}
      hint={t("inventory:documents.post.dateHint")}
    >
      <Input
        id={id}
        type="date"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  );
}

export function NoteField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <FormField id={id} label={label}>
      <Textarea
        id={id}
        value={value}
        maxLength={4000}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  );
}
