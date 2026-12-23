import { Link } from "@tanstack/react-router";
import { Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ListRowStatic,
  MetaLine,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { CompactDate } from "@/components/ui/compact-date";
import type { Movement } from "@/fetchers/inventory/stock";
import { cn } from "@/lib/cn";
import { LotNumber } from "./lot-number";
import { stockItemCode } from "./pickers";
import { useFormatQuantity } from "./quantity";

/** What a movement was, in words. */
export function useMovementLabels(): Record<Movement["entryType"], string> {
  const { t } = useTranslation();
  return {
    receipt: t("inventory:movements.types.receipt"),
    shipment: t("inventory:movements.types.shipment"),
    move_out: t("inventory:movements.types.move_out"),
    move_in: t("inventory:movements.types.move_in"),
    adjust_in: t("inventory:movements.types.adjust_in"),
    adjust_out: t("inventory:movements.types.adjust_out"),
    count_in: t("inventory:movements.types.count_in"),
    count_out: t("inventory:movements.types.count_out"),
    scrap: t("inventory:movements.types.scrap"),
    issue: t("inventory:movements.types.issue"),
    issue_return: t("inventory:movements.types.issue_return"),
    output: t("inventory:movements.types.output"),
    lot_out: t("inventory:movements.types.lot_out"),
    lot_in: t("inventory:movements.types.lot_in"),
  };
}

const LINK =
  "rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** One change of stock. `hideItem` on pages that are about that item. */
export function MovementRow({
  workspaceId,
  movement,
  hideItem,
}: {
  workspaceId: string;
  movement: Movement;
  hideItem?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useMovementLabels();
  const format = useFormatQuantity();
  const out = movement.quantity.startsWith("-");
  const kind = labels[movement.entryType];

  let source: ReactNode = null;
  if (movement.document) {
    source = (
      <Link
        to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
        params={{ workspaceId, documentId: movement.document.id }}
        className={LINK}
      >
        {movement.document.number}
      </Link>
    );
  } else if (movement.count) {
    source = (
      <Link
        to="/dashboard/workspace/$workspaceId/inventory/counts/$countId"
        params={{ workspaceId, countId: movement.count.id }}
        className={LINK}
      >
        {movement.count.number}
      </Link>
    );
  }
  return (
    <li>
      <ListRowStatic
        title={
          hideItem ? (
            kind
          ) : (
            <>
              <Link
                to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                params={{ workspaceId, itemId: movement.item.id }}
                search={{ view: "stock" }}
                className={LINK}
              >
                {stockItemCode(movement.item)}
              </Link>{" "}
              <span className="font-normal text-muted-foreground">
                {movement.item.name}
              </span>
            </>
          )
        }
        muted={movement.reversed}
        meta={
          <>
            {movement.reversal && (
              <Badge variant="outline">
                <Undo2 aria-hidden />
                {t("inventory:movements.reversal")}
              </Badge>
            )}
            {movement.reversed && (
              <Badge variant="outline">
                {t("inventory:movements.reversed")}
              </Badge>
            )}
            <MetaLine
              // Two lines on a tablet, so the item's name keeps its room.
              className="sm:max-w-sm sm:justify-end xl:max-w-none"
              parts={[
                !hideItem && kind,
                movement.bin ? (
                  <Link
                    key="bin"
                    to="/dashboard/workspace/$workspaceId/inventory/locations/$binId"
                    params={{ workspaceId, binId: movement.bin.id }}
                    className={LINK}
                  >
                    {movement.bin.code}
                  </Link>
                ) : (
                  movement.site.code
                ),
                movement.lot && (
                  <LotNumber
                    key="lot"
                    workspaceId={workspaceId}
                    lot={movement.lot}
                  />
                ),
                source,
                movement.reason ?? movement.comment,
                movement.user?.name,
                <CompactDate key="date" value={movement.createdAt} />,
              ]}
            />
            <span
              className={cn(
                "order-first font-medium text-[13px] tabular-nums sm:order-none sm:min-w-24 sm:text-right",
                movement.reversed && "text-muted-foreground line-through",
              )}
            >
              {out ? "" : "+"}
              {format(movement.quantity, movement.item.unitCode)}
            </span>
          </>
        }
      />
    </li>
  );
}
