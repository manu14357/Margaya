import {
  Barcode,
  CircleAlert,
  CircleCheck,
  MapPin,
  Package,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LoadError } from "@/components/maintenance/maintenance-common";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type FloorBin,
  type FloorBinStock,
  type FloorItem,
  type FloorItemStock,
  type FloorScan,
  scanFloorCode,
} from "@/fetchers/inventory/counts";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { inventoryErrorText } from "./count-errors";
import { useLotText } from "./lot-number";
import { stockItemCode } from "./pickers";
import { useFormatQuantity } from "./quantity";
import { type FloorLot, onlyMatch, PickRow, ScanChoices } from "./scan-choices";
import { ScanField } from "./scan-field";

// What the three jobs of the floor Scan page share: one scan field that
// turns a code into a location or an item, messages that stay on the page
// (a toast is gone before a glove is off), and large rows.

export const PRIMARY_BUTTON = "h-14 w-full text-base sm:h-14 sm:text-base";

export type Notice = { tone: "error" | "success"; text: string };

export function NoticeBar({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  const failed = notice.tone === "error";
  const Icon = failed ? CircleAlert : CircleCheck;
  return (
    <p
      role={failed ? "alert" : "status"}
      className={cn(
        "flex items-start gap-3 rounded-lg border px-4 py-3 text-base",
        failed
          ? "border-destructive/40 bg-destructive/8 text-destructive-foreground"
          : "border-success/40 bg-success/8",
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-5 shrink-0",
          !failed && "text-success-foreground",
        )}
      />
      <span className="min-w-0 break-words">{notice.text}</span>
    </p>
  );
}

/**
 * The page's scan field. `blocked` refuses a scan while a number is typed
 * and not saved, so a scan never throws a result away.
 */
export function FloorScanField({
  workspaceId,
  label,
  hint,
  onBin,
  onItem,
  onLot,
  onNotice,
  onRestore,
  blocked = false,
}: {
  workspaceId: string;
  label: string;
  hint?: string;
  onBin: (bin: FloorBin) => void;
  onItem: (item: FloorItem) => void;
  onLot: (lot: FloorLot) => void;
  onNotice: (notice: Notice | null) => void;
  onRestore?: (text: string) => void;
  /** Asked after `onRestore`, so it sees the text without the scan in it. */
  blocked?: boolean;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const [choices, setChoices] = useState<{
    code: string;
    found: FloorScan;
  } | null>(null);
  // Only the newest scan counts: a slow answer never overtakes it.
  const latest = useRef(0);
  const take = {
    bin: (bin: FloorBin) => {
      setChoices(null);
      onBin(bin);
    },
    item: (item: FloorItem) => {
      setChoices(null);
      onItem(item);
    },
    lot: (lot: FloorLot) => {
      setChoices(null);
      onLot(lot);
    },
  };

  const onCode = async (code: string) => {
    if (blocked) {
      onNotice({ tone: "error", text: t("inventory:scan.unsaved") });
      return;
    }
    latest.current += 1;
    const turn = latest.current;
    setPending(true);
    setChoices(null);
    onNotice(null);
    try {
      const found = await scanFloorCode(workspaceId, code);
      if (turn !== latest.current) return;
      const match = onlyMatch(found);
      if (match?.bin) take.bin(match.bin);
      else if (match?.item) take.item(match.item);
      else if (match?.lot) take.lot(match.lot);
      else setChoices({ code, found });
    } catch (caught) {
      if (turn !== latest.current) return;
      onNotice({
        tone: "error",
        text: inventoryErrorText(caught, t("inventory:scan.failed")),
      });
    } finally {
      if (turn === latest.current) setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ScanField
        floor
        label={label}
        hint={hint}
        pending={pending}
        onRestore={onRestore}
        onCode={(code) => void onCode(code)}
      />
      {choices && (
        <ScanChoices
          floor
          code={choices.code}
          found={choices.found}
          onBin={take.bin}
          onItem={take.item}
          onLot={take.lot}
          onClose={() => setChoices(null)}
        />
      )}
    </div>
  );
}

/** A heading and what belongs to it. */
export function FloorSection({
  title,
  detail,
  children,
}: {
  title: ReactNode;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="min-w-0">
        <h2 className="break-words font-semibold text-lg leading-snug">
          {title}
        </h2>
        {detail && (
          <p className="break-words text-base text-muted-foreground">
            {detail}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}

export function FloorEmpty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-border border-dashed px-4 py-6 text-center text-base text-muted-foreground">
      {children}
    </p>
  );
}

/** Loading and error of one lookup; null once there is something to show. */
export function FloorPending({
  query,
}: {
  query: {
    isPending: boolean;
    error: unknown;
    data: unknown;
    refetch: () => unknown;
  };
}) {
  const { t } = useTranslation();
  if (query.data) return null;
  if (query.isPending) {
    return (
      <div className="flex flex-col gap-2" aria-hidden>
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (query.error instanceof HttpError && query.error.status === 404) {
    return <FloorEmpty>{t("inventory:scan.gone")}</FloorEmpty>;
  }
  return <LoadError onRetry={() => void query.refetch()} />;
}

type FloorStock = FloorBinStock["stock"][number];

/** What one location holds, as rows to tap: a row per lot. */
export function ItemRows({
  stock,
  onPick,
}: {
  stock: readonly FloorStock[];
  onPick: (item: FloorItem, lot: FloorStock["lot"]) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const lotText = useLotText();
  return (
    <ul className="flex flex-col gap-2">
      {stock.map(({ item, lot, onHand }) => (
        <li key={`${item.id}|${lot?.id ?? ""}`}>
          <PickRow
            floor
            icon={lot ? <Barcode aria-hidden /> : <Package aria-hidden />}
            title={item.name}
            detail={
              lot
                ? `${stockItemCode(item)} · ${lotText(lot)}`
                : stockItemCode(item)
            }
            value={
              onHand === null
                ? t("inventory:scan.hidden")
                : format(onHand, item.unit)
            }
            onClick={() => onPick(item, lot)}
          />
        </li>
      ))}
    </ul>
  );
}

export type FloorPlace = FloorItemStock["places"][number];

/** Where one item is, as rows to tap. */
export function PlaceRows({
  places,
  unit,
  onPick,
}: {
  places: readonly FloorPlace[];
  unit: string;
  /** Left out for places a row can't open (stock in no location). */
  onPick: (place: FloorPlace) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const lotText = useLotText();
  return (
    <ul className="flex flex-col gap-2">
      {places.map((place) => (
        <li
          key={`${place.site.id}|${place.bin?.id ?? ""}|${place.lot?.id ?? ""}`}
        >
          <PickRow
            floor
            icon={<MapPin aria-hidden />}
            title={place.bin?.code ?? t("inventory:counts.noBin")}
            detail={[
              place.bin && place.bin.name !== place.bin.code
                ? place.bin.name
                : null,
              place.site.name,
              place.lot && lotText(place.lot),
            ]
              .filter(Boolean)
              .join(" · ")}
            value={
              place.onHand === null
                ? t("inventory:scan.hidden")
                : format(place.onHand, unit)
            }
            onClick={() => onPick(place)}
          />
        </li>
      ))}
    </ul>
  );
}

/** Says why some quantities are missing, when they are. */
export function HiddenNote({
  quantities,
}: {
  quantities: readonly (string | null)[];
}) {
  const { t } = useTranslation();
  const { canReadStock } = useWorkspacePermission();
  return quantities.some((quantity) => quantity === null) ? (
    <p className="text-muted-foreground text-sm">
      {canReadStock()
        ? t("inventory:scan.hiddenNote")
        : t("inventory:scan.hiddenForYou")}
    </p>
  ) : null;
}
