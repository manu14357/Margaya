import { Barcode, MapPin, Package, X } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type {
  FloorBin,
  FloorItem,
  FloorScan,
} from "@/fetchers/inventory/counts";
import { cn } from "@/lib/cn";
import { useLotText } from "./lot-number";
import { stockItemCode } from "./pickers";

export type FloorLot = FloorScan["lots"][number];

/** What an exact scan stands for, when it is one thing only. */
export function onlyMatch(found: FloorScan) {
  const [bin] = found.bins;
  const [item] = found.items;
  const [lot] = found.lots;
  const matches = found.bins.length + found.items.length + found.lots.length;
  if (!found.exact || matches !== 1) return null;
  return bin ? { bin } : item ? { item } : lot ? { lot } : null;
}

/** A code that means nothing, or more than one thing: choose what it was. */
export function ScanChoices({
  code,
  found,
  onBin,
  onItem,
  onLot,
  onClose,
  floor = false,
}: {
  code: string;
  found: FloorScan;
  onBin: (bin: FloorBin) => void;
  onItem: (item: FloorItem) => void;
  onLot: (lot: FloorLot) => void;
  onClose: () => void;
  floor?: boolean;
}) {
  const { t } = useTranslation();
  const lotText = useLotText();
  const empty =
    found.bins.length + found.items.length + found.lots.length === 0;
  return (
    <div role="alert" className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <p
          className={cn("min-w-0 break-words", floor ? "text-base" : "text-sm")}
        >
          {empty
            ? t("inventory:scan.choices.none", { code })
            : found.exact
              ? t("inventory:scan.choices.several", { code })
              : t("inventory:scan.choices.near", { code })}
        </p>
        <Button
          type="button"
          variant="ghost"
          size={floor ? "icon-xl" : "icon-sm"}
          aria-label={t("inventory:scan.choices.close")}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      {!empty && (
        <ul className="flex flex-col gap-2">
          {found.bins.map((bin) => (
            <li key={bin.id}>
              <PickRow
                icon={<MapPin aria-hidden />}
                title={bin.code}
                detail={[bin.name !== bin.code ? bin.name : "", bin.site.name]
                  .filter(Boolean)
                  .join(" · ")}
                onClick={() => onBin(bin)}
                floor={floor}
              />
            </li>
          ))}
          {found.items.map((item) => (
            <li key={item.id}>
              <PickRow
                icon={<Package aria-hidden />}
                title={item.name}
                detail={stockItemCode(item)}
                onClick={() => onItem(item)}
                floor={floor}
              />
            </li>
          ))}
          {found.lots.map((lot) => (
            <li key={lot.id}>
              <PickRow
                icon={<Barcode aria-hidden />}
                title={lotText(lot)}
                detail={`${stockItemCode(lot.item)} · ${lot.item.name}`}
                onClick={() => onLot(lot)}
                floor={floor}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A large tappable row: an icon, a name, a detail and a value at the end. */
export function PickRow({
  icon,
  title,
  detail,
  value,
  onClick,
  disabled,
  floor = false,
}: {
  icon?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  value?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  floor?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex w-full min-w-0 items-center gap-3 rounded-lg border border-border bg-card px-3 text-start outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60 [&>svg]:shrink-0 [&>svg]:text-muted-foreground",
        floor ? "min-h-16 py-3 [&>svg]:size-5" : "min-h-11 py-2 [&>svg]:size-4",
      )}
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "break-words font-medium",
            floor ? "text-base leading-snug" : "text-sm",
          )}
        >
          {title}
        </span>
        {detail && (
          <span
            className={cn(
              "break-words text-muted-foreground",
              floor ? "text-sm" : "text-xs",
            )}
          >
            {detail}
          </span>
        )}
      </span>
      {value !== undefined && (
        <span
          className={cn(
            "shrink-0 text-end font-medium tabular-nums",
            floor ? "text-base" : "text-sm",
          )}
        >
          {value}
        </span>
      )}
    </button>
  );
}
