import { CalendarX, CircleCheck } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { getPriorityIcon } from "@/lib/priority";
import {
  type GaugeStatus,
  gaugeStatusVariant,
  type Severity,
  useQualityLabels,
} from "./quality-labels";

// Small building blocks shared by the Quality screens, so the lists and the
// record pages read the same way as the rest of Margaya.

/** Severity reads like a task's priority: its icon and hue, then the word. */
const SEVERITY_PRIORITY: Record<Severity, string> = {
  critical: "urgent",
  major: "high",
  minor: "medium",
};

export function SeverityMark({
  severity,
  className,
}: {
  severity: Severity;
  className?: string;
}) {
  const labels = useQualityLabels();
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 font-medium text-foreground text-xs [&_svg]:size-3.5",
        className,
      )}
      data-severity={severity}
    >
      <span aria-hidden className="inline-flex">
        {getPriorityIcon(SEVERITY_PRIORITY[severity])}
      </span>
      {labels.severity[severity]}
    </span>
  );
}

/** An NCR's state: a neutral chip with a status dot (open = in progress). */
export function IssueStatusChip({ closed }: { closed: boolean }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          closed ? "bg-(--status-completed)" : "bg-(--status-started)",
        )}
      />
      {closed ? t("quality:issue.closed") : t("quality:issue.open")}
    </Badge>
  );
}

/** A gauge's calibration state in words, tinted by how urgent it is. */
export function GaugeStatusChip({ status }: { status: GaugeStatus }) {
  const labels = useQualityLabels();
  return (
    <Badge variant={gaugeStatusVariant(status)}>
      {labels.gaugeStatus[status]}
    </Badge>
  );
}

/** True when a not-done action's due day is before today (local time). */
export function isPastDue(
  dueDate: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!dueDate) return false;
  const due = new Date(dueDate);
  if (Number.isNaN(due.getTime())) return false;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return due.getTime() < today.getTime();
}

/** An action's state as text: done, overdue (with an icon), due or open. */
export function ActionDue({
  done,
  cancelled = false,
  dueDate,
  dateText,
}: {
  done: boolean;
  cancelled?: boolean;
  dueDate: string | Date | null | undefined;
  dateText: string;
}) {
  const { t } = useTranslation();
  if (done) {
    return (
      <span className="inline-flex items-center gap-1">
        <CircleCheck aria-hidden className="size-3 text-(--status-completed)" />
        {t("quality:actions.done")}
      </span>
    );
  }
  if (cancelled) return <span>{t("quality:actions.cancelled")}</span>;
  if (dueDate && isPastDue(dueDate)) {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-destructive-foreground">
        <CalendarX aria-hidden className="size-3" />
        {t("quality:actions.overdue", { date: dateText })}
      </span>
    );
  }
  return (
    <span>
      {dueDate
        ? t("quality:actions.due", { date: dateText })
        : t("quality:actions.open")}
    </span>
  );
}

/** Muted metadata separated by middle dots; empty parts drop out. */
export function MetaLine({
  parts,
  className,
}: {
  parts: ReadonlyArray<ReactNode>;
  className?: string;
}) {
  const shown = parts.filter(
    (part) =>
      part !== null && part !== undefined && part !== false && part !== "",
  );
  if (shown.length === 0) return null;
  return (
    <span
      className={cn(
        "inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 wrap-anywhere text-muted-foreground text-xs",
        className,
      )}
    >
      {shown.map((part, index) => (
        // The parts are a fixed, ordered set for one row.
        // biome-ignore lint/suspicious/noArrayIndexKey: positional parts
        <span key={index} className="inline-flex min-w-0 items-center gap-1.5">
          {/* The dot trails its part so a wrapped line never starts with one. */}
          {part}
          {index < shown.length - 1 && <span aria-hidden>·</span>}
        </span>
      ))}
    </span>
  );
}

/**
 * A titled block of a record page (Affected material, Actions, Links): the
 * same heading, spacing and action slot as the record's Tasks and History.
 */
export function QualitySection({
  id,
  title,
  badge,
  actions,
  children,
  className,
}: {
  id: string;
  title: ReactNode;
  /** Beside the title: a count or a status chip. */
  badge?: ReactNode;
  /** Right of the title: small ghost buttons (Add, Link). */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn("flex min-w-0 flex-col gap-2", className)}
    >
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id={id} className="font-semibold text-sm">
            {title}
          </h2>
          {badge}
        </div>
        {actions && (
          <div className="flex items-center gap-1 pointer-coarse:gap-3">
            {actions}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

/** A section with nothing in it yet: one muted sentence in a dashed box. */
export function SectionEmpty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-border border-dashed px-3 py-2.5 text-muted-foreground text-sm">
      {children}
    </p>
  );
}

/** The bordered list a section's rows sit in. */
export function SectionList({ children }: { children: ReactNode }) {
  return (
    <ul className="flex flex-col divide-y divide-border rounded-md border border-border bg-card">
      {children}
    </ul>
  );
}

/**
 * The inline "add" form under a section's list: labelled fields that wrap,
 * then Cancel and the submit button, right-aligned.
 */
export function InlineAddForm({
  label,
  onSubmit,
  children,
  footer,
}: {
  /** The form's accessible name, e.g. "Add affected material". */
  label: string;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <form
      aria-label={label}
      onSubmit={onSubmit}
      className="flex flex-col gap-3 rounded-md border border-border bg-card p-3"
    >
      {children}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {footer}
      </div>
    </form>
  );
}

/** One label/value pair of a record's property panel. */
export function PropertyRow({
  label,
  htmlFor,
  children,
}: {
  label: ReactNode;
  /** The control the label names, when the value is one. */
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-9 grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-3 py-0.5 pointer-coarse:min-h-11">
      <dt className="min-w-0 text-muted-foreground text-xs">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="cursor-default">
            {label}
          </label>
        ) : (
          label
        )}
      </dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
        {children}
      </dd>
    </div>
  );
}

/**
 * A date saved when the field is left. A date box reports every key typed in
 * it, so saving each change would store years like 0002.
 */
export function SavedDateInput({
  id,
  value,
  onSave,
}: {
  id: string;
  value: string | null;
  onSave: (value: string | null) => void;
}) {
  const saved = value ?? "";
  const [draft, setDraft] = useState(saved);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== input.current) setDraft(saved);
  }, [saved]);
  return (
    <Input
      ref={input}
      id={id}
      type="date"
      size="sm"
      className="w-full"
      min="2000-01-01"
      max="9999-12-31"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      onBlur={(event) => {
        const field = event.currentTarget;
        if (!field.validity.valid) {
          // Half a date reads as "", which would clear the saved one.
          field.value = saved;
          setDraft(saved);
        } else if (field.value !== saved) {
          onSave(field.value || null);
        }
      }}
    />
  );
}

/**
 * The record's properties: a card beside the content on wide screens, above
 * it in two columns on tablets, one column on phones.
 */
export function PropertyPanel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="@container/properties rounded-lg border border-border bg-card px-3 py-2"
    >
      <dl className="grid gap-x-6 @xl/properties:grid-cols-2">{children}</dl>
    </section>
  );
}
