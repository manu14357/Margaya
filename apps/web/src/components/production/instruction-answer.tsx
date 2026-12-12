import { Camera, Check, MessageSquare, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  InstructionRunStep,
  StepAnswerInput,
} from "@/fetchers/production/instructions";
import { cn } from "@/lib/cn";
import { resolveFileUrl } from "@/lib/file-preview";
import { formatDateTime } from "@/lib/format";
import { typedDecimal } from "@/lib/typed-decimal";
import { useInstructionLabels, useLimits } from "./instruction-ui";

const BIG = "h-14 w-full text-base sm:h-14 sm:text-base";
const NUMBER = /^-?\d{1,12}(\.\d{1,6})?$/;

export type StepDraft = { value: string; note: string };

export const draftOf = (step: InstructionRunStep): StepDraft => ({
  value:
    step.checkKind === "number" || step.checkKind === "text"
      ? String(step.record?.value ?? "")
      : "",
  note: step.record?.note ?? "",
});

/**
 * What leaving the step has to save: typed text that isn't saved yet, or the
 * confirmation of a step with nothing to answer. "invalid" keeps the person
 * on the step; null saves nothing.
 */
export function pendingAnswer(
  step: InstructionRunStep,
  draft: StepDraft,
): StepAnswerInput | "invalid" | null {
  const saved = draftOf(step);
  const note = draft.note.trim() || null;
  const noteChanged = draft.note.trim() !== saved.note.trim();
  const { checkKind, record } = step;
  if (checkKind === null) {
    return !record || noteChanged ? { note } : null;
  }
  if (checkKind === "number" || checkKind === "text") {
    const value =
      checkKind === "number" ? typedDecimal(draft.value) : draft.value.trim();
    if (value === "") {
      return noteChanged && record ? { value: record.value, note } : null;
    }
    if (checkKind === "number" && !NUMBER.test(value)) return "invalid";
    return value !== saved.value.trim() || noteChanged ? { value, note } : null;
  }
  if (!noteChanged || !record) return null;
  return checkKind === "photo"
    ? { fileId: record.photo?.id, note }
    : { value: record.value, note };
}

/** The control a step's check needs, large enough for a gloved hand. */
export function InstructionAnswer({
  step,
  draft,
  onDraftChange,
  enabled,
  busy,
  onAnswer,
  onSaveDraft,
  onPhoto,
}: {
  step: InstructionRunStep;
  draft: StepDraft;
  onDraftChange: (draft: StepDraft) => void;
  enabled: boolean;
  busy: boolean;
  onAnswer: (input: StepAnswerInput) => void;
  /** Saves what is typed in `draft`. */
  onSaveDraft: () => void;
  onPhoto: (file: File) => void;
}) {
  const { t } = useTranslation();
  const labels = useInstructionLabels();
  const limitsOf = useLimits();
  const id = useId();
  const camera = useRef<HTMLInputElement>(null);
  const { checkKind, record } = step;
  const note = draft.note.trim() || null;
  const limits = checkKind === "number" ? limitsOf(step) : null;
  const unsaved = pendingAnswer(step, draft);
  // A photo taken without a connection is shown from this device.
  const taken = record?.photo?.url.startsWith("blob:")
    ? record.photo.url
    : null;
  const photo = record?.photo
    ? (taken ?? resolveFileUrl(record.photo.url))
    : null;

  return (
    <section className="flex min-w-0 flex-col gap-3">
      {checkKind && (
        <div className="flex items-start justify-between gap-3">
          <h3
            id={`${id}-label`}
            className="min-w-0 break-words font-medium text-lg"
          >
            {step.checkLabel ?? labels.check[checkKind]}
          </h3>
          {step.required && !record && (
            <Badge variant="outline" className="shrink-0 text-sm sm:text-sm">
              {t("production:instructions.steps.required")}
            </Badge>
          )}
        </div>
      )}
      {limits && (
        <p id={`${id}-limits`} className="text-base text-muted-foreground">
          {limits}
        </p>
      )}

      {enabled && checkKind === "pass_fail" && (
        <div className="grid grid-cols-2 gap-3">
          <Button
            variant="outline"
            aria-pressed={record?.value === true}
            className={cn(
              BIG,
              record?.value === true &&
                "border-success bg-success/12 ring-1 ring-success/40",
            )}
            disabled={busy}
            onClick={() => onAnswer({ value: true, note })}
          >
            <Check aria-hidden />
            {t("production:instructions.player.pass")}
          </Button>
          <Button
            variant="destructive-outline"
            aria-pressed={record?.value === false}
            className={cn(
              BIG,
              record?.value === false &&
                "border-destructive bg-destructive/12 ring-1 ring-destructive/40",
            )}
            disabled={busy}
            onClick={() => onAnswer({ value: false, note })}
          >
            <X aria-hidden />
            {t("production:instructions.player.fail")}
          </Button>
        </div>
      )}

      {enabled && checkKind === "list" && (
        <div className="grid grid-cols-2 gap-2">
          {step.options.map((option) => (
            <Button
              key={option}
              variant="outline"
              aria-pressed={record?.value === option}
              className={cn(
                "h-auto min-h-14 whitespace-normal break-words py-2 text-base sm:h-auto sm:text-base",
                record?.value === option &&
                  "border-primary bg-accent ring-1 ring-primary/40",
              )}
              disabled={busy}
              onClick={() => onAnswer({ value: option, note })}
            >
              {option}
            </Button>
          ))}
        </div>
      )}

      {enabled && (checkKind === "number" || checkKind === "text") && (
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onSaveDraft();
          }}
        >
          {checkKind === "number" ? (
            <Input
              aria-labelledby={`${id}-label`}
              aria-describedby={limits ? `${id}-limits` : undefined}
              aria-invalid={
                (draft.value !== "" && unsaved === "invalid") || undefined
              }
              inputMode="decimal"
              autoComplete="off"
              maxLength={20}
              placeholder={step.unit ?? undefined}
              value={draft.value}
              onChange={(event) =>
                onDraftChange({ ...draft, value: event.target.value })
              }
              className="h-14 flex-1 text-lg sm:text-lg [&_[data-slot=input]]:h-full sm:[&_[data-slot=input]]:h-full"
            />
          ) : (
            <Textarea
              aria-labelledby={`${id}-label`}
              rows={3}
              maxLength={2000}
              value={draft.value}
              onChange={(event) =>
                onDraftChange({ ...draft, value: event.target.value })
              }
              className="flex-1 text-base sm:text-base"
            />
          )}
          <Button
            type="submit"
            className="h-14 px-6 text-base sm:h-14 sm:text-base"
            loading={busy}
            disabled={unsaved === null || unsaved === "invalid"}
          >
            {t("production:instructions.player.save")}
          </Button>
        </form>
      )}

      {checkKind === "photo" && photo && (
        <img
          src={photo}
          alt={t("production:instructions.player.photoOf", {
            title: step.title,
          })}
          className="max-h-60 w-full rounded-md border border-border bg-muted/40 object-contain"
        />
      )}
      {checkKind === "photo" && record?.photo && !photo && (
        <p className="text-base text-muted-foreground">
          {t("production:instructions.player.photoWaiting")}
        </p>
      )}
      {enabled && checkKind === "photo" && (
        <>
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            data-testid="step-photo-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onPhoto(file);
            }}
          />
          <Button
            variant="outline"
            className={BIG}
            loading={busy}
            onClick={() => camera.current?.click()}
          >
            <Camera aria-hidden />
            {record
              ? t("production:instructions.player.replacePhoto")
              : t("production:instructions.player.takePhoto")}
          </Button>
        </>
      )}

      <AnswerLine step={step} showValue={!enabled} />
      {enabled && (checkKind === null || record || draft.value !== "") && (
        <NoteField
          saved={record?.note ?? ""}
          value={draft.note}
          onChange={(value) => onDraftChange({ ...draft, note: value })}
          canSave={unsaved !== null && unsaved !== "invalid" && Boolean(record)}
          busy={busy}
          onSave={onSaveDraft}
        />
      )}
    </section>
  );
}

function NoteField({
  saved,
  value,
  onChange,
  canSave,
  busy,
  onSave,
}: {
  saved: string;
  value: string;
  onChange: (value: string) => void;
  canSave: boolean;
  busy: boolean;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(saved !== "" || value !== "");
  if (!open) {
    return (
      <Button
        variant="ghost"
        className="h-11 self-start text-base text-muted-foreground sm:h-11 sm:text-base"
        onClick={() => setOpen(true)}
      >
        <MessageSquare aria-hidden />
        {t("production:instructions.player.addNote")}
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-base sm:text-base">
        {t("production:instructions.player.note")}
      </Label>
      <Textarea
        id={id}
        rows={2}
        maxLength={2000}
        value={value}
        className="text-base sm:text-base"
        onChange={(event) => onChange(event.target.value)}
      />
      {canSave && value.trim() !== saved.trim() && (
        <Button
          variant="outline"
          className="h-11 self-end text-base sm:h-11 sm:text-base"
          loading={busy}
          onClick={onSave}
        >
          {t("production:instructions.player.saveNote")}
        </Button>
      )}
    </div>
  );
}

/** The answer in words: "Pass", "22.5 Nm", the chosen option or the text. */
export function useAnswerText() {
  const { t } = useTranslation();
  return (step: InstructionRunStep): string | null => {
    const { record, checkKind } = step;
    if (!record) return null;
    if (checkKind === null) {
      return t("production:instructions.player.confirmed");
    }
    if (checkKind === "photo") {
      return t("production:instructions.checks.photo");
    }
    if (record.value === true) return t("production:instructions.player.pass");
    if (record.value === false) return t("production:instructions.player.fail");
    return [record.value, checkKind === "number" && step.unit]
      .filter((part) => part !== null && part !== false)
      .join(" ");
  };
}

/** Who answered, when, and whether it was outside the limits. */
export function AnswerLine({
  step,
  showValue,
}: {
  step: InstructionRunStep;
  showValue: boolean;
}) {
  const { t, i18n } = useTranslation();
  const answerText = useAnswerText();
  const { record } = step;
  if (!record) {
    return showValue ? (
      <p className="text-base text-muted-foreground">
        {t("production:instructions.player.notAnswered")}
      </p>
    ) : null;
  }
  const outside = record.passed === false && step.checkKind === "number";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {(showValue || outside) && (
        <p className="flex flex-wrap items-center gap-2 text-base">
          {showValue && (
            <span className="min-w-0 whitespace-pre-line break-words font-medium">
              {answerText(step)}
            </span>
          )}
          {outside && (
            <Badge variant="error" className="text-sm sm:text-sm">
              {t("production:instructions.player.outside")}
            </Badge>
          )}
        </p>
      )}
      <p className="text-muted-foreground text-sm">
        {[
          record.recordedBy &&
            t("production:instructions.player.answered", {
              name: record.recordedBy,
            }),
          formatDateTime(record.recordedAt, i18n.language),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {showValue && record.note && (
        <p className="whitespace-pre-line break-words text-base">
          {record.note}
        </p>
      )}
    </div>
  );
}
