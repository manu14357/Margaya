import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/cn";

// The Quality lists share the register look of Assets and locations: a
// compact toolbar on the card surface, then rows that are one line on wide
// screens and two on phones (number and title, then the meta).

/** Filter selects: compact, sized to their words, never squeezed. */
export const FILTER_SELECT =
  "h-7.5 w-auto min-w-32 max-w-56 text-xs sm:text-xs";

/** The toolbar above a list: search first, filters wrap onto a new line. */
export function ListToolbar({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-border/80 border-b bg-card px-3 py-2 sm:px-4"
      data-slot="quality-toolbar"
    >
      {children}
    </div>
  );
}

/** One compact filter of a list: what it filters, and its choices. */
export function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  /** The filter's accessible name, e.g. "Severity". */
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <Select value={value} onValueChange={(next) => next && onChange(next as T)}>
      <SelectTrigger size="sm" className={FILTER_SELECT} aria-label={label}>
        <SelectValue>
          {options.find((option) => option.value === value)?.label ?? label}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The toolbar's search field: a row of its own on phones, then it grows. */
export function ToolbarSearch({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Placeholder and accessible name. */
  label: string;
}) {
  return (
    <div className="relative w-full min-[480px]:w-auto min-[480px]:min-w-48 min-[480px]:max-w-80 min-[480px]:flex-1">
      <Search
        aria-hidden
        className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 text-muted-foreground"
      />
      <Input
        type="search"
        value={value}
        maxLength={200}
        onChange={(event) => onChange(event.target.value)}
        placeholder={label}
        aria-label={label}
        className="h-7.5 [&_[data-slot=input]]:h-7 [&_[data-slot=input]]:pl-8 [&_[data-slot=input]]:text-xs"
      />
    </div>
  );
}

/**
 * One row of a Quality list. Wide: number, title, then the meta at the end.
 * Phones: the number and title (up to two lines) on top, the meta (status
 * chip first) under them.
 */
export function ListRow({
  number,
  title,
  meta,
  onClick,
  muted = false,
}: {
  number: string;
  title: ReactNode;
  meta: ReactNode;
  onClick: () => void;
  /** Done or closed work: the title steps back. */
  muted?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-12 w-full flex-col gap-1 border-border/50 border-b px-3 py-2 text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:flex-row sm:items-center sm:gap-3 sm:px-4"
    >
      <span className="flex min-w-0 items-baseline gap-2 sm:flex-1 sm:items-center">
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums sm:w-24">
          {number}
        </span>
        <span
          className={cn(
            "line-clamp-2 min-w-0 break-words font-medium text-[13px] leading-[18px] sm:line-clamp-1",
            muted ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {title}
        </span>
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:shrink-0 sm:flex-nowrap sm:justify-end">
        {meta}
      </span>
    </button>
  );
}
