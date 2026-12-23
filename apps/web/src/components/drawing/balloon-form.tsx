import { Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toNumber } from "@/components/quality/inspection/lot-cells";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  type Balloon,
  type DrawingFeature,
  parseCallout,
  type UpdateBalloonInput,
} from "@/fetchers/quality/drawing";
import { cn } from "@/lib/cn";
import { BalloonMark, balloonTone } from "./balloon-mark";
import { FEATURES, useDrawingLabels } from "./drawing-labels";

type Draft = {
  number: string;
  text: string;
  name: string;
  feature: DrawingFeature;
  kind: Balloon["kind"];
  quantity: string;
  nominal: string;
  lowerLimit: string;
  upperLimit: string;
  unit: string;
  note: string;
};

const typed = (value: number | null) => (value === null ? "" : String(value));

const draftOf = (balloon: Balloon): Draft => ({
  number: String(balloon.number),
  text: balloon.text,
  name: balloon.name ?? "",
  feature: balloon.feature,
  kind: balloon.kind,
  quantity: String(balloon.quantity),
  nominal: typed(balloon.nominal),
  lowerLimit: typed(balloon.lowerLimit),
  upperLimit: typed(balloon.upperLimit),
  unit: balloon.unit ?? "",
  note: balloon.note ?? "",
});

const whole = (text: string) => {
  const value = toNumber(text);
  return value !== null && Number.isInteger(value) && value >= 1 ? value : null;
};

/** The fields that differ from what is saved, or what is wrong with them. */
export function balloonChanges(
  draft: Draft,
  balloon: Balloon,
): { body: UpdateBalloonInput } | { problem: string } {
  const nominal = toNumber(draft.nominal);
  const lowerLimit = toNumber(draft.lowerLimit);
  const upperLimit = toNumber(draft.upperLimit);
  const number = whole(draft.number);
  const quantity = whole(draft.quantity);
  if ([nominal, lowerLimit, upperLimit].some((value) => Number.isNaN(value))) {
    return { problem: "quality:plans.problems.number" };
  }
  if (lowerLimit !== null && upperLimit !== null && lowerLimit > upperLimit) {
    return { problem: "quality:plans.problems.limits" };
  }
  if (number === null || quantity === null) {
    return { problem: "quality:drawings.problems.count" };
  }
  const next = {
    number,
    text: draft.text.trim(),
    name: draft.name.trim() || null,
    feature: draft.feature,
    kind: draft.kind,
    quantity,
    nominal: draft.kind === "number" ? nominal : null,
    lowerLimit: draft.kind === "number" ? lowerLimit : null,
    upperLimit: draft.kind === "number" ? upperLimit : null,
    unit: draft.kind === "number" ? draft.unit.trim() || null : null,
    note: draft.note.trim() || null,
  };
  return {
    body: Object.fromEntries(
      Object.entries(next).filter(
        ([key, value]) => balloon[key as keyof typeof next] !== value,
      ),
    ),
  };
}

function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <Label htmlFor={id} className="text-muted-foreground text-xs">
        {label}
      </Label>
      {children(id)}
    </div>
  );
}

/**
 * One balloon's characteristic. Each field saves when it is left; a new
 * callout text is read into the numbers first.
 */
export function BalloonForm({
  drawingId,
  balloon,
  canEdit,
  autoFocus,
  onSave,
  onRemove,
}: {
  drawingId: string;
  balloon: Balloon;
  canEdit: boolean;
  /** A balloon just placed: its callout is what to type first. */
  autoFocus: boolean;
  onSave: (body: UpdateBalloonInput) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const labels = useDrawingLabels();
  const [draft, setDraft] = useState(() => draftOf(balloon));
  const [reading, setReading] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const callout = useRef<HTMLInputElement>(null);
  const read = useRef(balloon.text);

  // A colleague's change, or an undo, shows while nobody types here.
  useEffect(() => {
    if (form.current?.contains(document.activeElement)) return;
    setDraft(draftOf(balloon));
    read.current = balloon.text;
  }, [balloon]);
  useEffect(() => {
    if (autoFocus) callout.current?.focus();
  }, [autoFocus]);

  const result = balloonChanges(draft, balloon);
  const problem = "problem" in result ? result.problem : null;
  const save = (next: Draft) => {
    const changes = balloonChanges(next, balloon);
    if ("body" in changes && Object.keys(changes.body).length > 0) {
      onSave(changes.body);
    }
  };
  const set = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  /** Choices have no "leaving": they save at once. */
  const choose = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    save(next);
  };

  const readCallout = async () => {
    const text = draft.text.trim();
    if (!text || text === read.current) {
      save(draft);
      return;
    }
    read.current = text;
    setReading(true);
    const dimension = await parseCallout(drawingId, text).catch(() => null);
    setReading(false);
    const next: Draft = dimension
      ? {
          ...draft,
          text: dimension.text,
          feature: dimension.feature,
          kind: dimension.kind,
          quantity: String(dimension.quantity),
          nominal: typed(dimension.nominal),
          lowerLimit: typed(dimension.lowerLimit),
          upperLimit: typed(dimension.upperLimit),
          unit: dimension.unit ?? "",
        }
      : draft;
    if (dimension) read.current = dimension.text;
    setDraft(next);
    save(next);
  };

  const input =
    (key: "nominal" | "lowerLimit" | "upperLimit") => (id: string) => (
      <Input
        id={id}
        size="sm"
        inputMode="decimal"
        autoComplete="off"
        disabled={!canEdit}
        value={draft[key]}
        onChange={(event) => set({ [key]: event.target.value })}
        onBlur={() => save(draft)}
      />
    );

  return (
    <form
      ref={form}
      aria-label={t("quality:drawings.formLabel", { number: balloon.number })}
      className="space-y-3 border-border border-b bg-muted/20 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void readCallout();
      }}
    >
      <div className="flex items-center gap-2">
        <BalloonMark number={balloon.number} tone={balloonTone(balloon)} />
        <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">
          {labels.source[balloon.source]}
        </span>
        {canEdit && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t("quality:drawings.removeNumber", {
              number: balloon.number,
            })}
            onClick={onRemove}
          >
            <Trash2 aria-hidden />
          </Button>
        )}
      </div>
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2">
        <Field label={t("quality:drawings.fields.number")}>
          {(id) => (
            <Input
              id={id}
              size="sm"
              inputMode="numeric"
              disabled={!canEdit}
              value={draft.number}
              onChange={(event) => set({ number: event.target.value })}
              onBlur={() => save(draft)}
            />
          )}
        </Field>
        <Field label={t("quality:drawings.fields.callout")}>
          {(id) => (
            <Input
              ref={callout}
              id={id}
              size="sm"
              autoComplete="off"
              aria-busy={reading}
              placeholder={t("quality:drawings.calloutExample")}
              maxLength={500}
              disabled={!canEdit}
              value={draft.text}
              onChange={(event) => set({ text: event.target.value })}
              onBlur={() => void readCallout()}
            />
          )}
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t("quality:drawings.fields.feature")}>
          {(id) => (
            <Select
              value={draft.feature}
              disabled={!canEdit}
              onValueChange={(next) =>
                next && choose({ feature: next as DrawingFeature })
              }
            >
              <SelectTrigger id={id} size="sm" className="w-full min-w-0">
                <SelectValue>{labels.feature[draft.feature]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {FEATURES.map((feature) => (
                  <SelectItem key={feature} value={feature}>
                    {labels.feature[feature]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label={t("quality:drawings.fields.check")}>
          {(id) => (
            <Select
              value={draft.kind}
              disabled={!canEdit}
              onValueChange={(next) =>
                next && choose({ kind: next as Balloon["kind"] })
              }
            >
              <SelectTrigger id={id} size="sm" className="w-full min-w-0">
                <SelectValue>
                  {draft.kind === "number"
                    ? t("quality:plans.kind.number")
                    : t("quality:plans.kind.pass_fail")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="number">
                  {t("quality:plans.kind.number")}
                </SelectItem>
                <SelectItem value="pass_fail">
                  {t("quality:plans.kind.pass_fail")}
                </SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>
      </div>
      {draft.kind === "number" && (
        <div className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-4 lg:grid-cols-2">
          <Field label={t("quality:plans.fields.nominal")}>
            {input("nominal")}
          </Field>
          <Field label={t("quality:plans.fields.unit")}>
            {(id) => (
              <Input
                id={id}
                size="sm"
                maxLength={40}
                disabled={!canEdit}
                value={draft.unit}
                onChange={(event) => set({ unit: event.target.value })}
                onBlur={() => save(draft)}
              />
            )}
          </Field>
          <Field label={t("quality:plans.fields.lowerLimit")}>
            {input("lowerLimit")}
          </Field>
          <Field label={t("quality:plans.fields.upperLimit")}>
            {input("upperLimit")}
          </Field>
        </div>
      )}
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2">
        <Field label={t("quality:drawings.fields.quantity")}>
          {(id) => (
            <Input
              id={id}
              size="sm"
              inputMode="numeric"
              disabled={!canEdit}
              value={draft.quantity}
              onChange={(event) => set({ quantity: event.target.value })}
              onBlur={() => save(draft)}
            />
          )}
        </Field>
        <Field label={t("quality:drawings.fields.name")}>
          {(id) => (
            <Input
              id={id}
              size="sm"
              maxLength={200}
              disabled={!canEdit}
              value={draft.name}
              onChange={(event) => set({ name: event.target.value })}
              onBlur={() => save(draft)}
            />
          )}
        </Field>
      </div>
      <Field label={t("quality:drawings.fields.note")}>
        {(id) => (
          <Textarea
            id={id}
            size="sm"
            rows={2}
            maxLength={2000}
            disabled={!canEdit}
            value={draft.note}
            onChange={(event) => set({ note: event.target.value })}
            onBlur={() => save(draft)}
          />
        )}
      </Field>
      <p
        role="status"
        className="empty:hidden text-destructive-foreground text-xs"
      >
        {problem ? t(problem) : ""}
      </p>
      <button type="submit" className="sr-only" tabIndex={-1}>
        {t("quality:record.save")}
      </button>
    </form>
  );
}
