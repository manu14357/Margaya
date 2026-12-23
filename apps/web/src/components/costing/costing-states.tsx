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

/** Placeholder rows while a costing list loads. */
export function CostingRowsSkeleton({ rows = 5 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div className="divide-y divide-border/50" aria-busy="true">
      <span className="sr-only">{t("costing:states.loading")}</span>
      {Array.from({ length: rows }, (_, index) => `cost-skeleton-${index}`).map(
        (key) => (
          <div key={key} className="flex h-11 items-center gap-3 px-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 flex-1" />
            <Skeleton className="h-3 w-16" />
          </div>
        ),
      )}
    </div>
  );
}

/** A list that failed to load, with a retry. */
export function CostingLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex items-center gap-3 px-4 py-6 text-muted-foreground text-sm"
    >
      <span>{t("costing:states.loadError")}</span>
      <Button variant="outline" size="xs" onClick={onRetry}>
        {t("costing:states.retry")}
      </Button>
    </div>
  );
}

/** An empty list: what goes here, and the first action if allowed. */
export function CostingEmpty({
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
