import { compareDecimal } from "@margaya/apps";
import { PackagePlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { LotLink } from "@/components/lots/lot-status";
import {
  LoadError,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { OrderOutput, OrderUnit } from "@/fetchers/production/materials";
import { useOrderOutput } from "@/hooks/queries/production/use-materials";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { isMovable, type MaterialOrder } from "./material-ui";
import { OutputReceiveDialog } from "./output-receive-dialog";
import { StockMoves } from "./stock-moves";

const above = (value: string) => compareDecimal(value, "0") > 0;
const SHOWN = 24;

/** "Finished goods" of a work order: what went into stock and what waits. */
export function OrderOutputSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: MaterialOrder;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const query = useOrderOutput(workspaceId, order.id);
  const { canCompleteWorkOrders } = useWorkspacePermission();
  const [open, setOpen] = useState(false);
  const { data } = query;
  const waits = data ? above(data.waiting) : false;
  const receives = waits && isMovable(order) && canCompleteWorkOrders();
  return (
    <RecordSection
      id="order-output"
      title={t("production:output.title")}
      actions={
        receives && (
          <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
            <PackagePlus aria-hidden />
            {t("production:output.receive")}
          </Button>
        )
      }
    >
      {query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : !data ? (
        <Skeleton className="h-14 w-full" />
      ) : !above(data.completed) && !above(data.received) ? (
        <SectionEmpty>{t("production:output.empty")}</SectionEmpty>
      ) : (
        <p className="text-sm">
          {t("production:output.receivedOf", {
            received: format(data.received),
            quantity: format(data.quantity, data.unit),
          })}
          {waits && (
            <span className="text-muted-foreground">
              {" · "}
              {t("production:output.waiting", {
                quantity: format(data.waiting, data.unit),
              })}
            </span>
          )}
        </p>
      )}
      {data && data.units.length > 0 && (
        <UnitList workspaceId={workspaceId} output={data} />
      )}
      {data && (
        <StockMoves
          workspaceId={workspaceId}
          order={order}
          documents={data.documents}
          inventory={data.inventory}
          unit={data.unit}
        />
      )}
      {data && (
        <OutputReceiveDialog
          workspaceId={workspaceId}
          order={order}
          output={data}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </RecordSection>
  );
}

/** The batch or the serial numbers this order makes. */
function UnitList({
  workspaceId,
  output,
}: {
  workspaceId: string;
  output: OrderOutput;
}) {
  const { t } = useTranslation();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadLots } = useWorkspacePermission();
  const [all, setAll] = useState(false);
  const opens = isEnabled("lots") && canReadLots();
  const { units } = output;
  const state = (unit: OrderUnit) =>
    unit.status === "scrapped"
      ? t("production:output.unit.scrapped")
      : above(unit.received)
        ? t("production:output.unit.received")
        : unit.status === "completed"
          ? t("production:output.unit.finished")
          : null;
  return (
    <div className="space-y-1">
      <h3 className="text-muted-foreground text-xs">
        {output.tracking === "serial"
          ? t("production:output.serials")
          : t("production:output.batches")}
      </h3>
      <ul className="flex flex-wrap gap-1.5">
        {(all ? units : units.slice(0, SHOWN)).map((unit) => {
          const word = state(unit);
          return (
            <li key={unit.lotId}>
              <Badge variant="outline" className="gap-1.5 font-normal">
                {opens ? (
                  <LotLink
                    workspaceId={workspaceId}
                    lotId={unit.lotId}
                    number={unit.number}
                    className="font-mono font-normal"
                  />
                ) : (
                  <span className="font-mono">{unit.number}</span>
                )}
                {word && <span className="text-muted-foreground">{word}</span>}
              </Badge>
            </li>
          );
        })}
      </ul>
      {!all && units.length > SHOWN && (
        <Button variant="ghost" size="xs" onClick={() => setAll(true)}>
          {t("production:output.showAll", { count: units.length })}
        </Button>
      )}
    </div>
  );
}
