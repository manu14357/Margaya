import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Sheet, SheetContent, SheetPanel } from "@/components/ui/sheet";
import { SheetHeaderBar } from "@/components/ui/sheet-header-bar";
import type { PlanOperation, PlanOrder } from "@/fetchers/scheduling/schedule";
import { type ScheduleFormat, useDescribeDelay } from "./schedule-words";

/** What the plan found no time for, each with why. */
export function UnplacedSheet({
  open,
  onOpenChange,
  operations,
  orders,
  format,
  onSelect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  operations: readonly PlanOperation[];
  orders: ReadonlyMap<string, PlanOrder>;
  format: ScheduleFormat;
  onSelect: (operationId: string) => void;
}) {
  const { t } = useTranslation();
  const describe = useDescribeDelay(format);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right">
        <SheetHeaderBar
          title={t("scheduling:timeline.unplacedTitle")}
          description={t("scheduling:timeline.unplacedDescription")}
        />
        <SheetPanel className="p-0">
          <ul className="divide-y divide-border/60">
            {operations.map((operation) => {
              const order = orders.get(operation.orderId);
              return (
                <li key={operation.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(operation.id)}
                    className="flex w-full items-center gap-3 px-6 py-3 text-start text-sm outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-medium">
                        {operation.name}
                      </span>
                      <span className="block break-words text-muted-foreground text-xs">
                        {[order?.number, order?.item.name]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {operation.delay && (
                        <span className="mt-1 block break-words">
                          {describe(operation.delay, operation.orderId)}
                        </span>
                      )}
                    </span>
                    <ChevronRight
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </SheetPanel>
      </SheetContent>
    </Sheet>
  );
}
