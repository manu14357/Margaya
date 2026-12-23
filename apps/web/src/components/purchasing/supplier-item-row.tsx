import { Link } from "@tanstack/react-router";
import {
  CircleDollarSign,
  MoreHorizontal,
  Pencil,
  Star,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  ConfirmDelete,
  MetaLine,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type { SupplierItem } from "@/fetchers/purchasing/suppliers";
import { useSupplierItemMutations } from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { cn } from "@/lib/cn";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { Money } from "./price";
import { itemCode } from "./purchase-item-picker";
import { SupplierItemDialog } from "./supplier-item-dialog";
import { SupplierPricesDialog } from "./supplier-prices-dialog";
import {
  SupplierApprovalMark,
  SupplierStatusBadge,
  supplierLink,
  TEXT_LINK,
  usePurchasingError,
} from "./supplier-ui";

/** A date-only value stays on its calendar day in every time zone. */
export const dayLabel = (day: string) => formatDateMedium(`${day}T00:00:00`);

/** The price breaks, smallest quantity first. "Hidden" without the right. */
export function PriceBreaks({ link }: { link: SupplierItem }) {
  const { t } = useTranslation();
  const formatQuantity = useFormatQuantity();
  if (link.prices.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("purchasing:suppliers.prices.none")}
      </p>
    );
  }
  return (
    <ul className="flex flex-wrap gap-1.5">
      {link.prices.map((price) => (
        <li
          key={price.id}
          className="inline-flex flex-wrap items-baseline gap-x-1.5 rounded-md border border-border/80 bg-background px-2 py-1 text-xs"
        >
          <span className="text-muted-foreground">
            {t("purchasing:suppliers.prices.from", {
              quantity: formatQuantity(
                price.minQuantity,
                link.purchaseUnit.code,
              ),
            })}
          </span>
          <Money
            value={price.unitPrice}
            currency={price.currency}
            decimals={6}
            className="font-medium"
          />
          {price.validFrom && (
            <span className="text-muted-foreground">
              {t("purchasing:suppliers.prices.since", {
                date: dayLabel(price.validFrom),
              })}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * One item a supplier sells. On the supplier's page the row is about the
 * item, on the item's page about the supplier.
 */
export function SupplierItemRow({
  workspaceId,
  link,
  about,
  canEdit,
  pricesHidden,
  approvalRequired = false,
}: {
  workspaceId: string;
  link: SupplierItem;
  about: "item" | "supplier";
  approvalRequired?: boolean;
  canEdit: boolean;
  pricesHidden: boolean;
}) {
  const { t } = useTranslation();
  const formatQuantity = useFormatQuantity();
  const explain = usePurchasingError();
  const { remove } = useSupplierItemMutations(workspaceId);
  const [dialog, setDialog] = useState<"edit" | "prices" | "remove" | null>(
    null,
  );
  const name = about === "item" ? link.item.name : link.supplier.name;
  const ownUnit = link.purchaseUnit.id === link.unit.id;
  const leadTime = link.leadTimeDays ?? link.supplierLeadTimeDays;
  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };
  const menuLabel = t("purchasing:suppliers.items.actionsFor", { name });

  return (
    <li className="flex items-start gap-2 px-3 py-2.5">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-[11px] text-muted-foreground">
            {about === "item" ? itemCode(link.item) : link.supplier.number}
          </span>
          {about === "item" ? (
            <Link
              to="/dashboard/workspace/$workspaceId/items/item/$itemId"
              params={{ workspaceId, itemId: link.item.id }}
              className={cn(
                "min-w-0 break-words font-medium text-sm",
                TEXT_LINK,
                !link.active && "text-muted-foreground",
              )}
            >
              {name}
            </Link>
          ) : (
            <span
              className={cn(
                "min-w-0 break-words font-medium text-sm [&_a]:rounded-sm [&_a]:underline-offset-4 [&_a]:hover:underline",
                !link.active && "text-muted-foreground",
              )}
            >
              {supplierLink(workspaceId, link.supplier.id, name)}
            </span>
          )}
          {link.preferred && (
            <Badge variant="outline" className="gap-1">
              <Star aria-hidden className="size-3" />
              {t("purchasing:suppliers.items.preferred")}
            </Badge>
          )}
          {!link.active && (
            <Badge variant="outline">
              {t("purchasing:suppliers.items.off")}
            </Badge>
          )}
          {about === "supplier" && link.supplier.status !== "active" && (
            <SupplierStatusBadge status={link.supplier.status} />
          )}
          {about === "supplier" && (
            <SupplierApprovalMark
              approved={link.supplier.approved}
              required={approvalRequired}
              status={link.supplier.status}
            />
          )}
        </div>
        <MetaLine
          parts={[
            link.supplierPartNumber &&
              t("purchasing:suppliers.items.partNumberIs", {
                number: link.supplierPartNumber,
              }),
            !ownUnit &&
              t("purchasing:suppliers.items.holds", {
                unit: link.purchaseUnit.code,
                quantity: formatQuantity(link.conversionFactor, link.unit.code),
              }),
            link.minOrderQuantity &&
              t("purchasing:suppliers.items.minimumIs", {
                quantity: formatQuantity(
                  link.minOrderQuantity,
                  link.purchaseUnit.code,
                ),
              }),
            link.orderMultiple &&
              t("purchasing:suppliers.items.multipleIs", {
                quantity: formatQuantity(
                  link.orderMultiple,
                  link.purchaseUnit.code,
                ),
              }),
            leadTime !== null &&
              t("purchasing:suppliers.items.leadTimeIs", { count: leadTime }),
          ]}
        />
        {link.notes && (
          <p className="whitespace-pre-wrap break-words text-muted-foreground text-xs">
            {link.notes}
          </p>
        )}
        <PriceBreaks link={link} />
      </div>
      {canEdit && (
        <>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={menuLabel}
                  title={menuLabel}
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end" className="min-w-44">
              {/* Without the right to see prices there is nothing to change. */}
              {!pricesHidden && (
                <MenuItem onClick={() => setDialog("prices")}>
                  <CircleDollarSign aria-hidden />
                  {t("purchasing:suppliers.prices.edit")}
                </MenuItem>
              )}
              <MenuItem onClick={() => setDialog("edit")}>
                <Pencil aria-hidden />
                {t("purchasing:suppliers.items.edit")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                onClick={() => setDialog("remove")}
              >
                <Trash2 aria-hidden />
                {t("purchasing:suppliers.items.remove")}
              </MenuItem>
            </MenuPopup>
          </Menu>
          <SupplierItemDialog
            workspaceId={workspaceId}
            link={link}
            open={dialog === "edit"}
            onOpenChange={close}
          />
          {!pricesHidden && (
            <SupplierPricesDialog
              workspaceId={workspaceId}
              link={link}
              open={dialog === "prices"}
              onOpenChange={close}
            />
          )}
          <ConfirmDelete
            name={
              about === "item"
                ? `${itemCode(link.item)} ${link.item.name}`
                : link.supplier.name
            }
            description={t("purchasing:suppliers.items.removeHint")}
            open={dialog === "remove"}
            onOpenChange={close}
            pending={remove.isPending}
            onConfirm={() =>
              remove.mutate(
                { supplierId: link.supplier.id, supplierItemId: link.id },
                {
                  onSuccess: () => {
                    toast.success(t("purchasing:suppliers.items.removed"));
                    setDialog(null);
                  },
                  onError: (caught) => toast.error(explain(caught)),
                },
              )
            }
          />
        </>
      )}
    </li>
  );
}
