import {
  CircleAlert,
  Ellipsis,
  type LucideIcon,
  MoreHorizontal,
  Pencil,
  Power,
  Search,
  Trash2,
} from "lucide-react";
import { cloneElement, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import {
  type TopBarOverflowItem,
  TopBarOverflowMenuItems,
  useInTopBar,
  useTopBarOverflowHost,
} from "@/components/common/header/top-bar-overflow";
import { CollapsibleProperties } from "@/components/record-page/collapsible-properties";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  FailureModeType,
  OrderImpact,
  OrderStatus,
  PlanFrequency,
  ProcessType,
} from "@/fetchers/maintenance/maintenance";
import { cn } from "@/lib/cn";
import { plainFieldMessage } from "@/lib/field-message";
import { HttpError } from "@/lib/http-error";

/** Static i18n labels for the app's enums. */
export function useMaintenanceLabels() {
  const { t } = useTranslation();
  return {
    status: {
      open: t("maintenance:status.open"),
      assigned: t("maintenance:status.assigned"),
      in_progress: t("maintenance:status.in_progress"),
      completed: t("maintenance:status.completed"),
      cancelled: t("maintenance:status.cancelled"),
    } satisfies Record<OrderStatus, string>,
    impact: {
      down: t("maintenance:impact.down"),
      planned: t("maintenance:impact.planned"),
      impact: t("maintenance:impact.impact"),
      none: t("maintenance:impact.none"),
    } satisfies Record<OrderImpact, string>,
    source: {
      reactive: t("maintenance:source.reactive"),
      scheduled: t("maintenance:source.scheduled"),
      quality: t("maintenance:source.quality"),
    },
    severity: {
      preventive: t("maintenance:severity.preventive"),
      operator_performed: t("maintenance:severity.operator_performed"),
      support_required: t("maintenance:severity.support_required"),
      oem_required: t("maintenance:severity.oem_required"),
    },
    frequency: {
      daily: t("maintenance:frequency.daily"),
      weekly: t("maintenance:frequency.weekly"),
      monthly: t("maintenance:frequency.monthly"),
      quarterly: t("maintenance:frequency.quarterly"),
      yearly: t("maintenance:frequency.yearly"),
    } satisfies Record<PlanFrequency, string>,
    processType: {
      process: t("maintenance:processType.process"),
      assembly: t("maintenance:processType.assembly"),
      inspection: t("maintenance:processType.inspection"),
      outside: t("maintenance:processType.outside"),
    } satisfies Record<ProcessType, string>,
    failureModeType: {
      maintenance: t("maintenance:failureModeType.maintenance"),
      quality: t("maintenance:failureModeType.quality"),
      operations: t("maintenance:failureModeType.operations"),
      other: t("maintenance:failureModeType.other"),
    } satisfies Record<FailureModeType, string>,
    priority: {
      "no-priority": t("maintenance:priority.none"),
      low: t("maintenance:priority.low"),
      medium: t("maintenance:priority.medium"),
      high: t("maintenance:priority.high"),
      urgent: t("maintenance:priority.urgent"),
    } as Record<string, string>,
    timeUnit: {
      minutes: t("maintenance:timeUnit.minutes"),
      hours: t("maintenance:timeUnit.hours"),
    },
  };
}

export type MaintenanceLabels = ReturnType<typeof useMaintenanceLabels>;

// An order's status reads like a task's: a neutral chip with the status
// hue as a small dot. Open and assigned wait (to do), then in progress.
const STATUS_DOT: Record<OrderStatus, string> = {
  open: "bg-(--status-unstarted)",
  assigned: "bg-(--status-unstarted)",
  in_progress: "bg-(--status-started)",
  completed: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const labels = useMaintenanceLabels();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", STATUS_DOT[status])}
      />
      {labels.status[status]}
    </Badge>
  );
}

/**
 * Impact, written out. "Down" is the only alarm (red, with an icon);
 * running with impact is a soft warning; a planned stop is plain text. So is
 * everything on a closed order: what it stopped is running again.
 */
export function ImpactBadge({
  impact,
  closed = false,
}: {
  impact: OrderImpact;
  closed?: boolean;
}) {
  const labels = useMaintenanceLabels();
  if (impact === "none") return null;
  if (impact === "planned" || closed) {
    return (
      <span className="whitespace-nowrap text-muted-foreground text-xs">
        {labels.impact[impact]}
      </span>
    );
  }
  return (
    <Badge variant={impact === "down" ? "error" : "warning"}>
      {impact === "down" && <CircleAlert aria-hidden />}
      {labels.impact[impact]}
    </Badge>
  );
}

/** A work center's state: red "Down" with an icon, or a quiet "Running". */
export function DownBadge({ down }: { down: boolean }) {
  const { t } = useTranslation();
  return down ? (
    <Badge variant="error">
      <CircleAlert aria-hidden />
      {t("maintenance:workCenters.down")}
    </Badge>
  ) : (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className="size-1.5 rounded-full bg-(--status-completed)"
      />
      {t("maintenance:workCenters.up")}
    </Badge>
  );
}

/** Placeholder rows shaped like ListRow while a list loads. */
export function RowsSkeleton({ rows = 5 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="divide-y divide-border/50"
      aria-busy="true"
      aria-label={t("maintenance:common.loading")}
    >
      {Array.from({ length: rows }, (_, index) => `mx-skeleton-${index}`).map(
        (key) => (
          <div
            key={key}
            className="flex min-h-14 flex-col justify-center gap-2 px-3 py-2 sm:min-h-12 sm:flex-row sm:items-center sm:gap-3 sm:px-4"
          >
            <div className="flex items-center gap-2 sm:flex-1">
              <Skeleton className="h-3 w-16 shrink-0" />
              <Skeleton className="h-3 flex-1" />
            </div>
            <Skeleton className="h-3 w-32 sm:w-24" />
          </div>
        ),
      )}
    </div>
  );
}

/** A list or record that failed to load, with a retry. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 px-3 py-6 text-muted-foreground text-sm sm:px-4"
    >
      <span>{t("maintenance:common.errorTitle")}</span>
      <Button variant="outline" size="xs" onClick={onRetry}>
        {t("maintenance:common.retry")}
      </Button>
    </div>
  );
}

/** An empty list or page: what goes here, and the first action if allowed. */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <Empty className={cn("py-14", className)}>
      <EmptyHeader>
        {icon && <EmptyMedia variant="icon">{icon}</EmptyMedia>}
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

/** The server's message for expected failures (400/409 text), else `fallback`. */
export function errorText(caught: unknown, fallback: string) {
  return caught instanceof HttpError && caught.message && caught.status < 500
    ? plainFieldMessage(caught.message)
    : fallback;
}

export const NONE = "none";

/** A labelled single select over id/label options, with an optional "none". */
export function OptionSelect({
  id,
  value,
  onChange,
  options,
  noneLabel,
  label,
  className,
  disabled,
  size,
}: {
  id?: string;
  value: string | null;
  onChange: (value: string | null) => void;
  options: readonly { value: string; label: string }[];
  /** Offers "none" (null) first when given. */
  noneLabel?: string;
  /** Accessible name when no visible label points at `id`. */
  label?: string;
  className?: string;
  disabled?: boolean;
  /** "sm": the compact toolbar filter; "lg": touch-first forms. */
  size?: "sm" | "lg";
}) {
  const chosen = options.find((option) => option.value === value);
  return (
    <Select
      value={value ?? NONE}
      disabled={disabled}
      onValueChange={(next) =>
        onChange(!next || next === NONE ? null : String(next))
      }
    >
      <SelectTrigger
        id={id}
        size={size}
        aria-label={label}
        className={cn(size === "sm" ? FILTER_SELECT : "w-full", className)}
      >
        <SelectValue className="truncate">
          {chosen?.label ?? noneLabel ?? ""}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {noneLabel !== undefined && (
          <SelectItem value={NONE}>{noneLabel}</SelectItem>
        )}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** "1 h 20 min" style durations from minutes. */
export function useFormatMinutes() {
  const { t } = useTranslation();
  return (minutes: number | null) => {
    if (minutes === null) return "—";
    const whole = Math.round(minutes);
    const hours = Math.floor(whole / 60);
    const rest = whole % 60;
    if (hours === 0) return t("maintenance:common.minutes", { count: rest });
    if (rest === 0) return t("maintenance:common.hours", { count: hours });
    return t("maintenance:common.hoursMinutes", { hours, minutes: rest });
  };
}

// ---------------------------------------------------------------------------
// List building blocks: the register look of Assets and locations (and the
// other manufacturing apps). A compact toolbar on the card surface, then
// rows that are one line on wide screens and two on phones.

/** Filter selects and date fields: compact, sized to their words. */
export const FILTER_SELECT =
  "h-7.5 w-auto min-w-32 max-w-56 text-xs sm:text-xs";
/** A date field the same height as FILTER_SELECT. */
export const FILTER_DATE =
  "h-7.5 w-auto min-w-36 [&_[data-slot=input]]:h-7 [&_[data-slot=input]]:text-xs [&_[data-slot=input]]:leading-7";

/** The toolbar above a list: search first, filters wrap; `trailing` ends it. */
export function ListToolbar({
  children,
  trailing,
}: {
  children?: ReactNode;
  /** Buttons at the end (Add, Import): they wrap under on phones. */
  trailing?: ReactNode;
}) {
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-border/80 border-b bg-card px-3 py-2 pointer-coarse:gap-2 sm:px-4"
      data-slot="maintenance-toolbar"
    >
      {children}
      {trailing && (
        <div className="ms-auto flex flex-wrap items-center gap-1.5 pointer-coarse:gap-2">
          {trailing}
        </div>
      )}
    </div>
  );
}

/** The toolbar's search: a row of its own on phones, then it grows. */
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
    <div
      className="relative w-full min-[480px]:w-auto min-[480px]:min-w-48 min-[480px]:max-w-80 min-[480px]:flex-1"
      data-tip="page.search"
    >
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

const ROW_CLASS =
  "flex min-h-12 w-full min-w-0 flex-col gap-1 px-3 py-2 text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:flex-row sm:items-center sm:gap-3 sm:px-4";

function RowBody({
  number,
  title,
  meta,
  muted,
}: {
  number?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  muted?: boolean;
}) {
  return (
    <>
      {/* The title keeps a share of a narrow row; the meta wraps instead. */}
      <span className="flex min-w-0 items-baseline gap-2 sm:min-w-[min(16rem,40%)] sm:flex-1 sm:items-center">
        {number !== undefined && (
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums sm:w-24">
            {number}
          </span>
        )}
        <span
          className={cn(
            "line-clamp-2 min-w-0 break-words font-medium text-[13px] leading-[18px] sm:line-clamp-1",
            muted ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {title}
        </span>
      </span>
      {meta && (
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap sm:justify-end">
          {meta}
        </span>
      )}
    </>
  );
}

/**
 * One row of a list that opens a page. Wide: number, title, then the meta at
 * the end. Phones: number and title (up to two lines), the meta under them
 * (status chip first).
 */
export function ListRowLink({
  link,
  number,
  title,
  meta,
  muted,
}: {
  /** The router link (`<Link to=… params=… />`); the row fills it. */
  link: ReactElement<{ className?: string; children?: ReactNode }>;
  number?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  muted?: boolean;
}) {
  return cloneElement(link, {
    className: ROW_CLASS,
    children: (
      <RowBody number={number} title={title} meta={meta} muted={muted} />
    ),
  });
}

/** A row that opens nothing itself: its actions sit at the end. */
export function ListRowStatic({
  number,
  title,
  meta,
  muted,
  actions,
}: {
  number?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  muted?: boolean;
  actions?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1 pe-2 hover:bg-accent/40 sm:pe-3">
      <div className={cn(ROW_CLASS, "hover:bg-transparent")}>
        <RowBody number={number} title={title} meta={meta} muted={muted} />
      </div>
      {actions && <div className="flex shrink-0 items-center">{actions}</div>}
    </div>
  );
}

/** The list rows' container: hairlines between rows, edge to edge. */
export function ListRows({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <ul
      aria-label={label}
      className="divide-y divide-border/50 border-border/50 border-b"
    >
      {children}
    </ul>
  );
}

/**
 * Muted metadata separated by middle dots; empty parts drop out. Each dot
 * leads its part and hangs in the gap before it, so the dot of a part that
 * wraps to the start of a line falls outside the left edge and is clipped:
 * no line ends with a dot, and no left-aligned line starts with one.
 */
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
        "inline-flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 overflow-x-clip wrap-anywhere text-muted-foreground text-xs",
        className,
      )}
    >
      {shown.map((part, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed, ordered set per row
          key={index}
          // A part that renders nothing goes, and its dot with it.
          className="inline-flex min-w-0 items-center [&:has(>[data-part]:empty)]:hidden"
        >
          {index > 0 && (
            <span aria-hidden className="-ms-4 w-4 shrink-0 text-center">
              ·
            </span>
          )}
          <span data-part className="contents">
            {part}
          </span>
        </span>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Record pages (order, plan, work center): a header, sections, and a
// property panel beside them on wide screens.

/** The body of a record page: content, then properties beside it from lg. */
export function RecordLayout({
  header,
  lead,
  aside,
  children,
}: {
  header: ReactNode;
  /** What to do next: above the properties on phones, not under them. */
  lead?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
      {header}
      <div
        className={cn(
          "grid gap-6",
          aside &&
            "lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-x-8",
        )}
      >
        {lead && <div className="min-w-0 lg:col-start-1">{lead}</div>}
        {aside && (
          <aside
            className={cn(
              "min-w-0 lg:sticky lg:top-0 lg:col-start-2 lg:row-start-1",
              lead && "lg:row-span-2",
            )}
          >
            <CollapsibleProperties>{aside}</CollapsibleProperties>
          </aside>
        )}
        <div className="min-w-0 space-y-6 lg:col-start-1">{children}</div>
      </div>
    </div>
  );
}

/** A record's heading: chips and number on one line, the title, then meta. */
export function RecordHeader({
  eyebrow,
  title,
  meta,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <header className="space-y-2">
      {eyebrow && (
        <div className="flex flex-wrap items-center gap-2">{eyebrow}</div>
      )}
      <h1 className="break-words font-semibold text-xl tracking-tight">
        {title}
      </h1>
      {meta && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-sm">
          {meta}
        </div>
      )}
    </header>
  );
}

/** A titled block of a record page, with an action slot on the right. */
export function RecordSection({
  id,
  title,
  actions,
  children,
}: {
  id: string;
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h2 id={id} className="font-semibold text-sm">
          {title}
        </h2>
        {actions && (
          <div className="flex flex-wrap items-center gap-1 pointer-coarse:gap-3">
            {actions}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

/** One label/value pair of a property panel. */
export function PropertyRow({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-9 grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-x-3 py-0.5 pointer-coarse:min-h-11">
      <dt className="min-w-0 text-muted-foreground text-xs">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-1.5 wrap-anywhere text-sm">
        {children}
      </dd>
    </div>
  );
}

/**
 * A record's properties: one card, two columns once the card itself is wide
 * enough for them. The window's width says nothing: in a 1000px window the
 * card is 320px wide beside the record, and full width folded above it.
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

/** A muted sentence in a dashed box, for a section with nothing in it. */
export function SectionEmpty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-border border-dashed px-3 py-2.5 text-muted-foreground text-sm">
      {children}
    </p>
  );
}

/** The bordered list a record section's rows sit in. */
export function SectionList({ children }: { children: ReactNode }) {
  return (
    <ul className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-md border border-border bg-card">
      {children}
    </ul>
  );
}

/** The record page's loading shape: header, then sections and properties. */
export function RecordSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("maintenance:common.loading")}
      className="mx-auto w-full max-w-5xl space-y-5 p-4 sm:p-6"
    >
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-6 w-2/3" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    </div>
  );
}

/** "Delete {{name}}?" with what deleting means; the action waits for `pending`. */
export function ConfirmDelete({
  name,
  title,
  action,
  description,
  open,
  onOpenChange,
  onConfirm,
  pending,
}: {
  name: string;
  /** For taking something off a record instead of deleting it. */
  title?: string;
  action?: string;
  description: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  pending?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {title ?? t("maintenance:common.deleteTitle", { name })}
          </AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            {t("maintenance:common.cancel")}
          </AlertDialogClose>
          <Button variant="destructive" loading={pending} onClick={onConfirm}>
            {action ?? t("maintenance:common.delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A row's "…" menu: edit, activate or deactivate, then delete. */
export function RowMenu({
  label,
  active,
  onEdit,
  onToggle,
  onDelete,
}: {
  /** "Actions for {{name}}". */
  label: string;
  active: boolean;
  onEdit?: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            title={label}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        {onEdit && (
          <MenuItem onClick={onEdit}>
            <Pencil aria-hidden />
            {t("maintenance:common.edit")}
          </MenuItem>
        )}
        <MenuItem onClick={onToggle}>
          <Power aria-hidden />
          {active
            ? t("maintenance:common.deactivate")
            : t("maintenance:common.activate")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={onDelete}>
          <Trash2 aria-hidden />
          {t("maintenance:common.delete")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

// ---------------------------------------------------------------------------
// Top-bar actions, as every app page has them: one primary action (its label
// while the bar has room, then its icon with the label as tooltip), the rest
// behind "More actions".

/** The page's one primary top-bar action. Give `render` to make it a link. */
export function HeaderAction({
  icon: Icon,
  label,
  onClick,
  render,
  variant = "default",
  loading,
  tip = variant === "default" ? "page.primary" : undefined,
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  render?: ReactElement;
  variant?: "default" | "outline";
  loading?: boolean;
  /** The control's name for hints (data-tip). */
  tip?: string;
}) {
  return (
    <Button
      size="xs"
      variant={variant}
      className="gap-1"
      aria-label={label}
      onClick={onClick}
      render={render}
      loading={loading}
      data-tip={tip}
    >
      <Icon aria-hidden className="size-3" />
      <TopBarLabel className="hidden sm:inline">{label}</TopBarLabel>
    </Button>
  );
}

export type MoreAction = {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect?: () => void;
  /** A link instead of a handler (`<Link to=… />`). */
  render?: ReactElement;
  destructive?: boolean;
  disabled?: boolean;
};

/**
 * The top bar's "More actions" menu; nothing when there are no actions. In a
 * crowded bar it also lists what the bar had no room for, so there is one
 * "…" rather than two.
 */
export function MoreActions({ actions }: { actions: readonly MoreAction[] }) {
  const inTopBar = useInTopBar();
  // Only a menu that shows may take over the bar's own (it stops drawing it).
  if (actions.length === 0) return null;
  return inTopBar ? (
    <TopBarMoreActions actions={actions} />
  ) : (
    <MoreActionsMenu actions={actions} overflow={null} />
  );
}

function TopBarMoreActions({ actions }: { actions: readonly MoreAction[] }) {
  const overflow = useTopBarOverflowHost();
  return <MoreActionsMenu actions={actions} overflow={overflow} />;
}

function MoreActionsMenu({
  actions,
  overflow,
}: {
  actions: readonly MoreAction[];
  overflow: TopBarOverflowItem[] | null;
}) {
  const { t } = useTranslation();
  const label = t("common:actions.moreActions");
  const plain = actions.filter((action) => !action.destructive);
  const destructive = actions.filter((action) => action.destructive);
  const item = (action: MoreAction) => (
    <MenuItem
      key={action.id}
      variant={action.destructive ? "destructive" : "default"}
      disabled={action.disabled}
      onClick={action.onSelect}
      render={action.render}
    >
      <action.icon aria-hidden />
      {action.label}
    </MenuItem>
  );
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            title={label}
            data-tip="page.more"
          />
        }
      >
        <Ellipsis aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-44">
        <TopBarOverflowMenuItems items={overflow} />
        {plain.map(item)}
        {plain.length > 0 && destructive.length > 0 && <MenuSeparator />}
        {destructive.map(item)}
      </MenuPopup>
    </Menu>
  );
}
