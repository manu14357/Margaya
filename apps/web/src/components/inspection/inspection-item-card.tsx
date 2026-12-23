import { Camera, Check, MessageSquare, Minus, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  AnswerInput,
  InspectionAnswer,
  InspectionItem,
} from "@/fetchers/inspection/inspection";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";

type Blocker = "required" | "photo_required";

type InspectionItemCardProps = {
  item: InspectionItem;
  answer: InspectionAnswer | undefined;
  /** The performer of an in-progress run: answers can change. */
  editable: boolean;
  blocker?: Blocker;
  onAnswer: (input: AnswerInput) => void;
  onPhoto: (file: File) => Promise<void>;
  /** Number items: the gauge behind the value (Quality app). */
  gauge?: ReactNode;
  /** Follow-up and amend actions of a completed run. */
  actions?: ReactNode;
};

// Measured values need every decimal they were entered with: the usual two
// or three would turn a limit of 12.0005 into 12.
export const formatMeasured = (value: number) =>
  formatNumber(value, { maximumFractionDigits: 10 });

const RESULT_STYLES = {
  pass: "border-success bg-success/12 text-success-foreground",
  fail: "border-destructive bg-destructive/12 text-destructive-foreground",
  na: "border-foreground/40 bg-accent text-foreground",
} as const;

/**
 * "2 to 5 bar", "at least 2", "at most 5", the nominal with its tolerances,
 * or null without limits.
 */
export function useLimitText(item: InspectionItem) {
  const { t } = useTranslation();
  const unit = item.unit ? ` ${item.unit}` : "";
  if (
    typeof item.nominal === "number" &&
    item.min !== null &&
    item.max !== null
  ) {
    return t("inspections:run.limitTolerance", {
      nominal: formatMeasured(item.nominal),
      plus: formatMeasured(item.tolPlus ?? 0),
      minus: formatMeasured(item.tolMinus ?? 0),
      min: formatMeasured(item.min),
      max: formatMeasured(item.max),
      unit,
    });
  }
  if (item.min !== null && item.max !== null) {
    return t("inspections:run.limitRange", {
      min: formatMeasured(item.min),
      max: formatMeasured(item.max),
      unit,
    });
  }
  if (item.min !== null) {
    return t("inspections:run.limitMin", {
      min: formatMeasured(item.min),
      unit,
    });
  }
  if (item.max !== null) {
    return t("inspections:run.limitMax", {
      max: formatMeasured(item.max),
      unit,
    });
  }
  return null;
}

function StateBadge({ state }: { state: InspectionAnswer["state"] }) {
  const { t } = useTranslation();
  if (state === "pass") {
    return <Badge variant="success">{t("inspections:result.pass")}</Badge>;
  }
  if (state === "fail") {
    return <Badge variant="error">{t("inspections:result.fail")}</Badge>;
  }
  if (state === "na") {
    return <Badge variant="outline">{t("inspections:result.na")}</Badge>;
  }
  return null;
}

function PassFailButtons({
  labelId,
  value,
  disabled,
  onPick,
}: {
  labelId: string;
  value: InspectionAnswer["result"] | undefined;
  disabled: boolean;
  onPick: (value: "pass" | "fail" | "na") => void;
}) {
  const { t } = useTranslation();
  const options = [
    { value: "pass", label: t("inspections:result.pass"), icon: Check },
    { value: "fail", label: t("inspections:result.fail"), icon: X },
    { value: "na", label: t("inspections:result.na"), icon: Minus },
  ] as const;
  return (
    <fieldset
      aria-labelledby={labelId}
      className="m-0 grid min-w-0 grid-cols-3 gap-2 border-0 p-0"
    >
      {options.map((option) => {
        const selected = value === option.value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onPick(option.value)}
            className={cn(
              "flex min-h-12 items-center justify-center gap-1.5 rounded-lg border-2 px-2 font-medium text-base outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-64",
              selected
                ? RESULT_STYLES[option.value]
                : "border-input bg-background hover:bg-accent",
            )}
          >
            <Icon aria-hidden className="size-5" />
            {option.label}
          </button>
        );
      })}
    </fieldset>
  );
}

/** A value that saves on blur or Enter, not on every keystroke. */
function useDraft(saved: string) {
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  return [draft, setDraft] as const;
}

function NumberAnswer({
  item,
  answer,
  labelId,
  disabled,
  onAnswer,
}: {
  item: InspectionItem;
  answer: InspectionAnswer | undefined;
  labelId: string;
  disabled: boolean;
  onAnswer: (input: AnswerInput) => void;
}) {
  const { t } = useTranslation();
  const saved =
    answer?.numberValue === null || answer?.numberValue === undefined
      ? ""
      : String(answer.numberValue);
  const [draft, setDraft] = useDraft(saved);
  const limits = useLimitText(item);
  const isNa = answer?.result === "na";

  const commit = () => {
    if (draft.trim() === saved) return;
    if (draft.trim() === "") {
      onAnswer({ numberValue: null });
      return;
    }
    const value = Number(draft.replace(",", "."));
    if (Number.isFinite(value)) onAnswer({ numberValue: value });
    else setDraft(saved);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-stretch gap-2">
        <div className="relative flex-1">
          <Input
            type="text"
            inputMode="decimal"
            aria-labelledby={labelId}
            aria-describedby={limits ? `${labelId}-limits` : undefined}
            className="h-12 text-lg sm:h-12"
            value={draft}
            disabled={disabled || isNa}
            placeholder={t("inspections:run.numberPlaceholder")}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commit();
              }
            }}
          />
        </div>
        {item.unit && (
          <span className="flex items-center text-muted-foreground text-sm">
            {item.unit}
          </span>
        )}
        <button
          type="button"
          aria-pressed={isNa}
          disabled={disabled}
          onClick={() => onAnswer({ result: isNa ? null : "na" })}
          className={cn(
            "min-h-12 min-w-16 rounded-lg border-2 px-3 font-medium text-base outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-64",
            isNa ? RESULT_STYLES.na : "border-input bg-background",
          )}
        >
          {t("inspections:result.na")}
        </button>
      </div>
      {limits && (
        <p id={`${labelId}-limits`} className="text-muted-foreground text-sm">
          {limits}
        </p>
      )}
    </div>
  );
}

function TextAnswer({
  answer,
  labelId,
  disabled,
  onAnswer,
}: {
  answer: InspectionAnswer | undefined;
  labelId: string;
  disabled: boolean;
  onAnswer: (input: AnswerInput) => void;
}) {
  const saved = answer?.textValue ?? "";
  const [draft, setDraft] = useDraft(saved);
  return (
    <Textarea
      aria-labelledby={labelId}
      className="min-h-20 text-base"
      value={draft}
      disabled={disabled}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== saved) onAnswer({ textValue: draft.trim() || null });
      }}
    />
  );
}

function PhotoStrip({
  answer,
  editable,
  onRemove,
}: {
  answer: InspectionAnswer | undefined;
  editable: boolean;
  onRemove: (id: string) => void;
}) {
  const { t } = useTranslation();
  const photos = answer?.photos ?? [];
  if (photos.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {photos.map((photo, index) => (
        <li key={photo.id} className="relative">
          <a href={photo.url} target="_blank" rel="noreferrer">
            <img
              src={photo.url}
              alt={t("inspections:run.photoAlt", { number: index + 1 })}
              className="size-20 rounded-md border object-cover"
            />
          </a>
          {editable && (
            <button
              type="button"
              aria-label={t("inspections:run.removePhoto", {
                number: index + 1,
              })}
              onClick={() => onRemove(photo.id)}
              className="-top-2 -right-2 absolute flex size-7 items-center justify-center rounded-full border bg-background shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden className="size-4" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function CommentField({
  answer,
  editable,
  onAnswer,
}: {
  answer: InspectionAnswer | undefined;
  editable: boolean;
  onAnswer: (input: AnswerInput) => void;
}) {
  const { t } = useTranslation();
  const saved = answer?.comment ?? "";
  const [draft, setDraft] = useDraft(saved);
  const [open, setOpen] = useState(false);
  const id = useId();

  if (!editable) {
    return saved ? (
      <p className="whitespace-pre-wrap rounded-md bg-muted px-3 py-2 text-sm">
        {saved}
      </p>
    ) : null;
  }
  if (!open && !saved) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="min-h-11 gap-1.5 text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <MessageSquare aria-hidden className="size-4" />
        {t("inspections:run.addComment")}
      </Button>
    );
  }
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-muted-foreground text-sm">
        {t("inspections:run.comment")}
      </label>
      <Textarea
        id={id}
        autoFocus={!saved}
        className="min-h-16 text-base"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== saved) onAnswer({ comment: draft.trim() || null });
          if (!draft.trim()) setOpen(false);
        }}
      />
    </div>
  );
}

function ReadOnlyValue({
  item,
  answer,
}: {
  item: InspectionItem;
  answer: InspectionAnswer | undefined;
}) {
  const { t } = useTranslation();
  if (!answer || answer.state === "unanswered") {
    return (
      <p className="text-muted-foreground text-sm">
        {t("inspections:run.notAnswered")}
      </p>
    );
  }
  if (item.kind === "number" && answer.numberValue !== null) {
    return (
      <p className="font-medium text-base tabular-nums">
        {formatMeasured(answer.numberValue)}
        {item.unit ? ` ${item.unit}` : ""}
      </p>
    );
  }
  if (item.kind === "text" && answer.textValue) {
    return <p className="whitespace-pre-wrap text-sm">{answer.textValue}</p>;
  }
  return null;
}

/**
 * One checklist item on the run screen: big pass/fail/N-A buttons, a number
 * with its accepted range, text or photos, a comment, and the required-photo
 * prompt when a failed item needs one.
 */
export default function InspectionItemCard({
  item,
  answer,
  editable,
  blocker,
  onAnswer,
  onPhoto,
  gauge,
  actions,
}: InspectionItemCardProps) {
  const { t } = useTranslation();
  const labelId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const limits = useLimitText(item);
  const state = answer?.state ?? "unanswered";
  const photoIds = answer?.photoIds ?? [];
  const needsPhoto =
    item.photoOnFail && state === "fail" && (answer?.photos.length ?? 0) === 0;

  const pickPhoto = () => fileInput.current?.click();
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      await onPhoto(file);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const photoButton = (prominent: boolean) => (
    <Button
      variant={prominent ? "default" : "outline"}
      className={cn("min-h-12 gap-2", prominent && "w-full")}
      loading={uploading}
      onClick={pickPhoto}
    >
      <Camera aria-hidden className="size-5" />
      {prominent
        ? t("inspections:run.takePhotoOfFailure")
        : t("inspections:run.addPhoto")}
    </Button>
  );

  return (
    <li
      data-item-id={item.id}
      className={cn(
        "space-y-3 rounded-xl border bg-card p-4",
        blocker && "border-destructive/60",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p id={labelId} className="font-medium text-base">
            {item.label}
            {item.required && (
              <span className="text-destructive" aria-hidden>
                {" *"}
              </span>
            )}
            {item.required && (
              <span className="sr-only">
                {` (${t("inspections:run.required")})`}
              </span>
            )}
          </p>
          {item.help && (
            <p className="text-muted-foreground text-sm">{item.help}</p>
          )}
          {!editable && item.kind === "number" && limits && (
            <p className="text-muted-foreground text-xs">{limits}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          {item.critical && (
            <Badge variant="warning">{t("inspections:run.critical")}</Badge>
          )}
          {!editable && <StateBadge state={state} />}
          {editable && item.kind === "number" && <StateBadge state={state} />}
        </div>
      </div>

      {editable ? (
        <>
          {item.kind === "pass_fail" && (
            <PassFailButtons
              labelId={labelId}
              value={answer?.result}
              disabled={uploading}
              onPick={(value) =>
                onAnswer({ result: answer?.result === value ? null : value })
              }
            />
          )}
          {item.kind === "number" && (
            <NumberAnswer
              item={item}
              answer={answer}
              labelId={labelId}
              disabled={false}
              onAnswer={onAnswer}
            />
          )}
          {item.kind === "text" && (
            <TextAnswer
              answer={answer}
              labelId={labelId}
              disabled={false}
              onAnswer={onAnswer}
            />
          )}
        </>
      ) : (
        <ReadOnlyValue item={item} answer={answer} />
      )}
      {item.kind === "number" && gauge}

      {needsPhoto && editable && (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/8 p-3"
        >
          <p className="font-medium text-sm">
            {t("inspections:run.photoRequiredPrompt")}
          </p>
          {photoButton(true)}
        </div>
      )}

      <PhotoStrip
        answer={answer}
        editable={editable}
        onRemove={(id) =>
          onAnswer({ photoIds: photoIds.filter((photoId) => photoId !== id) })
        }
      />

      {editable && (
        <>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => onFile(event.target.files?.[0])}
          />
          {!needsPhoto &&
            (item.kind === "photo" ? (
              photoButton(false)
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11 gap-1.5 text-muted-foreground"
                loading={uploading}
                onClick={pickPhoto}
              >
                <Camera aria-hidden className="size-4" />
                {t("inspections:run.addPhoto")}
              </Button>
            ))}
        </>
      )}

      <CommentField answer={answer} editable={editable} onAnswer={onAnswer} />

      {blocker && (
        <p className="text-destructive text-sm">
          {blocker === "required"
            ? t("inspections:run.blockerRequired")
            : t("inspections:run.blockerPhoto")}
        </p>
      )}

      {actions}
    </li>
  );
}
