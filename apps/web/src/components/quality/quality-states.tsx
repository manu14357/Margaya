import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { plainFieldMessage } from "@/lib/field-message";
import { formatDateMedium, formatDateShort } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { typedDecimal } from "@/lib/typed-decimal";

/** Placeholder rows while a Quality list loads. */
export function QualityRowsSkeleton({ rows = 5 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="divide-y divide-border/50"
      aria-busy="true"
      aria-label={t("quality:states.loading")}
    >
      {Array.from({ length: rows }, (_, index) => `quality-row-${index}`).map(
        (key) => (
          <div
            key={key}
            className="flex min-h-14 flex-col justify-center gap-2 px-3 py-2 sm:min-h-12 sm:flex-row sm:items-center sm:gap-3 sm:px-4"
          >
            <div className="flex items-center gap-2 sm:flex-1">
              <Skeleton className="h-3 w-20 shrink-0" />
              <Skeleton className="h-3 flex-1" />
            </div>
            <Skeleton className="h-3 w-32 sm:w-24" />
          </div>
        ),
      )}
    </div>
  );
}

/** A record page's skeleton: heading, property card and two sections. */
export function RecordPageSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("quality:states.loading")}
      className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6"
    >
      <div className="space-y-2">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-6 w-3/4 max-w-md" />
        <Skeleton className="h-3 w-56" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="order-2 space-y-6 lg:order-1">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
        <Skeleton className="order-1 h-40 w-full lg:order-2" />
      </div>
    </div>
  );
}

/** A list or record that failed to load, with a retry. */
export function QualityLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 px-3 py-6 text-muted-foreground text-sm sm:px-4"
    >
      <span>{t("quality:states.loadError")}</span>
      <Button variant="outline" size="xs" onClick={onRetry}>
        {t("quality:states.retry")}
      </Button>
    </div>
  );
}

/** An empty list: what goes here, and the first action if allowed. */
export function QualityEmpty({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Empty className="py-14">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

/** The API's own sentence for a refused write, or a general one. */
export function errorText(error: unknown, fallback: string): string {
  if (error instanceof HttpError && error.message) {
    // JSON bodies (preflight answers) carry a message field.
    try {
      const body = JSON.parse(error.message) as { message?: unknown };
      if (typeof body.message === "string" && body.message)
        return plainFieldMessage(body.message);
    } catch {
      return plainFieldMessage(error.message);
    }
  }
  return fallback;
}

/**
 * A typed quantity: null when empty, undefined when it is not a number of
 * zero or more. Takes a decimal comma, as most of the world types it.
 */
export function readQuantity(text: string): number | null | undefined {
  const value = typedDecimal(text);
  if (!value) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : undefined;
}

/** A picked calendar day as the task date it means: local midnight. */
export function dayToIso(day: string): string {
  return new Date(`${day}T00:00:00`).toISOString();
}

/**
 * A date in the app's language, like the rest of Margaya: "Mar 4" this
 * year, "Mar 4, 2025" in any other. A dash when there is none.
 */
export function shortDate(
  value: string | Date | null | undefined,
  locale?: string,
  now: Date = new Date(),
): string {
  if (!value) return "–";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "–";
  return date.getFullYear() === now.getFullYear()
    ? formatDateShort(date, locale)
    : formatDateMedium(date, locale);
}

/** Today (or `now`) as the calendar day the person is in: YYYY-MM-DD. */
export function localDay(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
