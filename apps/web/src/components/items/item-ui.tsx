import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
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
import { Skeleton } from "@/components/ui/skeleton";
import type { ItemRevisionStatus } from "@/fetchers/item/item";
import { cn } from "@/lib/cn";
import { useItemLabels } from "./item-labels";

// A revision's status reads like a task's: a neutral chip with the status
// hue as a small dot. Draft waits, released is done, obsolete is retired.
const STATUS_DOT: Record<ItemRevisionStatus, string> = {
  draft: "bg-(--status-unstarted)",
  released: "bg-(--status-completed)",
  obsolete: "bg-(--status-cancelled)",
};

export function RevisionStatusChip({
  status,
  className,
}: {
  status: ItemRevisionStatus;
  className?: string;
}) {
  const labels = useItemLabels();
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", className)}>
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", STATUS_DOT[status])}
      />
      {labels.status[status]}
    </Badge>
  );
}

/** A plain outline chip: inactive, superseded, from a change. */
export function ItemFlag({ children }: { children: ReactNode }) {
  return (
    <Badge variant="outline" className="font-normal text-muted-foreground">
      {children}
    </Badge>
  );
}

/** "rev B"; nothing for the initial revision. */
export function useRevisionLabel() {
  const { t } = useTranslation();
  return (revision: string) =>
    revision
      ? t("items:revision.label", { revision })
      : t("items:revision.initial");
}

/** Placeholder rows shaped like the list rows while a list loads. */
export function ItemsRowsSkeleton({ rows = 6 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="divide-y divide-border/50"
      aria-busy="true"
      aria-label={t("items:states.loading")}
    >
      {Array.from({ length: rows }, (_, index) => `items-row-${index}`).map(
        (key) => (
          <div
            key={key}
            className="flex min-h-14 flex-col justify-center gap-2 px-3 py-2 sm:min-h-12 sm:flex-row sm:items-center sm:gap-3 sm:px-4"
          >
            <div className="flex items-center gap-2 sm:flex-1">
              <Skeleton className="h-3 w-20 shrink-0" />
              <Skeleton className="h-3 flex-1" />
            </div>
            <Skeleton className="h-3 w-32 sm:w-28" />
          </div>
        ),
      )}
    </div>
  );
}

/** The item page's loading shape: header, then sections and properties. */
export function ItemPageSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("items:states.loading")}
      className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6"
    >
      <div className="space-y-2">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-6 w-3/4 max-w-md" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="order-2 space-y-4 lg:order-1">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
        <Skeleton className="order-1 h-56 w-full lg:order-2" />
      </div>
    </div>
  );
}

/** A list or record that failed to load, with a retry. */
export function ItemsLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 px-3 py-6 text-muted-foreground text-sm sm:px-4"
    >
      <span>{t("items:states.error")}</span>
      <Button variant="outline" size="xs" onClick={onRetry}>
        {t("items:states.retry")}
      </Button>
    </div>
  );
}

/** "Delete {{name}}?" with what deleting means; the action waits for `pending`. */
export function ItemsConfirmDelete({
  name,
  description,
  open,
  onOpenChange,
  onConfirm,
  pending,
}: {
  name: string;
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
            {t("items:confirmDelete.title", { name })}
          </AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            {t("items:actions.cancel")}
          </AlertDialogClose>
          <Button variant="destructive" loading={pending} onClick={onConfirm}>
            {t("items:actions.delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
