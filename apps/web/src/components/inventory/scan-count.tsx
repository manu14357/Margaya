import { Barcode, ListChecks, MapPin, Package, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type {
  FloorBin,
  FloorItem,
  StockCountLine,
  StockCountSummary,
} from "@/fetchers/inventory/counts";
import { useCountLines, useCounts } from "@/hooks/queries/inventory/use-counts";
import { CountEntry, type CountEntryPlace } from "./count-entry";
import { CountProgress } from "./count-labels";
import { useLotText } from "./lot-number";
import { stockItemCode } from "./pickers";
import { useFormatQuantity } from "./quantity";
import { showWhole } from "./quantity-pad";
import { type FloorLot, PickRow } from "./scan-choices";
import {
  FloorEmpty,
  FloorPending,
  FloorScanField,
  FloorSection,
  type Notice,
  NoticeBar,
  PRIMARY_BUTTON,
} from "./scan-floor";

/** Counting on the floor: an open count, a location, then item by item. */
export function ScanCount({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const [countId, setCountId] = useState<string | null>(null);
  const counts = useCounts(workspaceId, { status: "counting" });
  const open = counts.data?.pages.flatMap((page) => page.counts) ?? [];
  // With one open count there is nothing to choose.
  const count =
    open.find((known) => known.id === countId) ??
    (open.length === 1 ? open[0] : undefined);

  if (!counts.data) return <FloorPending query={counts} />;
  if (open.length === 0) {
    return <FloorEmpty>{t("inventory:scan.count.none")}</FloorEmpty>;
  }
  if (!count) {
    return (
      <FloorSection title={t("inventory:scan.count.choose")}>
        <ul className="flex flex-col gap-2">
          {open.map((option) => (
            <li key={option.id}>
              <PickRow
                floor
                icon={<ListChecks aria-hidden />}
                title={option.name ?? option.site.name}
                detail={[option.number, option.name ? option.site.name : null]
                  .filter(Boolean)
                  .join(" · ")}
                value={t("inventory:scan.count.progress", {
                  counted: option.progress.counted,
                  lines: option.progress.lines,
                })}
                onClick={() => setCountId(option.id)}
              />
            </li>
          ))}
        </ul>
        {counts.hasNextPage && (
          <Button
            variant="outline"
            className={PRIMARY_BUTTON}
            loading={counts.isFetchingNextPage}
            onClick={() => void counts.fetchNextPage()}
          >
            {t("inventory:counts.more")}
          </Button>
        )}
      </FloorSection>
    );
  }
  return (
    <Counting
      key={count.id}
      workspaceId={workspaceId}
      count={count}
      onChange={open.length > 1 ? () => setCountId(null) : undefined}
    />
  );
}

/** A location being counted; null is stock at the site in no location. */
type Place = { bin: { id: string; code: string } | null };

function Counting({
  workspaceId,
  count,
  onChange,
}: {
  workspaceId: string;
  count: StockCountSummary;
  /** Chooses another count; left out when there is only one. */
  onChange?: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const [place, setPlace] = useState<Place | null>(null);
  const [item, setItem] = useState<CountEntryPlace["item"] | null>(null);
  const [lot, setLot] = useState<CountEntryPlace["lot"]>(null);
  const [quantity, setQuantity] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);

  const lines = useCountLines(
    workspaceId,
    count.id,
    { binId: place ? (place.bin?.id ?? "none") : undefined },
    Boolean(place),
  );
  const next = useCountLines(
    workspaceId,
    count.id,
    { view: "uncounted" },
    !place,
  );
  const rows = lines.data?.pages.flatMap((page) => page.lines) ?? [];
  const placeName = (bin: Place["bin"]) =>
    bin?.code ?? t("inventory:counts.noBin");

  const openPlace = (bin: Place["bin"]) => {
    setNotice(null);
    close();
    setPlace({ bin });
  };
  const onBin = (bin: FloorBin) => {
    if (bin.site.id !== count.site.id) {
      setNotice({
        tone: "error",
        text: t("inventory:counts.lines.otherSite", {
          code: bin.code,
          site: bin.site.name,
        }),
      });
      return;
    }
    openPlace({ id: bin.id, code: bin.code });
  };
  const open = (
    scanned: CountEntryPlace["item"],
    number: CountEntryPlace["lot"] = null,
  ) => {
    if (!place) {
      setNotice({ tone: "error", text: t("inventory:scan.count.binFirst") });
      return;
    }
    setNotice(null);
    setItem(scanned);
    setLot(number);
    setQuantity("");
  };
  const onItem = (scanned: FloorItem) => open(scanned);
  const onLot = ({ item: scanned, ...number }: FloorLot) =>
    open(scanned, number);
  const close = () => {
    setItem(null);
    setLot(null);
    setQuantity("");
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-card p-4">
        <div className="min-w-0 flex-1">
          <p className="mb-2 break-words font-semibold text-base leading-snug">
            {count.name ?? count.number}
          </p>
          <CountProgress progress={count.progress} />
        </div>
        {onChange && (
          <Button
            variant="outline"
            className="h-14 shrink-0 sm:h-14"
            onClick={onChange}
          >
            {t("inventory:scan.count.change")}
          </Button>
        )}
      </div>

      <FloorScanField
        workspaceId={workspaceId}
        label={
          place
            ? t("inventory:scan.count.scanItem")
            : t("inventory:scan.count.scanBin")
        }
        hint={
          place
            ? t("inventory:scan.count.scanItemHint")
            : count.blind
              ? t("inventory:scan.count.blindHint")
              : undefined
        }
        onBin={onBin}
        onItem={onItem}
        onLot={onLot}
        onNotice={setNotice}
        onRestore={setQuantity}
        blocked={Boolean(item) && quantity !== ""}
      />
      <NoticeBar notice={notice} />

      {place && item ? (
        <div
          ref={showWhole}
          className="scroll-mb-4 rounded-lg border border-border bg-card p-4"
        >
          <CountEntry
            key={`${item.id}|${place.bin?.id ?? ""}|${lot?.id ?? ""}`}
            floor
            workspaceId={workspaceId}
            countId={count.id}
            place={{ item, bin: place.bin, lot }}
            quantity={quantity}
            onQuantityChange={setQuantity}
            listed={
              lines.data && !lines.hasNextPage
                ? rows.some(
                    (line) =>
                      line.item.id === item.id &&
                      (!lot || line.lot?.id === lot.id),
                  )
                : null
            }
            onCancel={close}
            onSaved={(result) => {
              navigator.vibrate?.(60);
              setNotice({
                tone: "success",
                text: !result
                  ? t("inventory:savedOnDevice")
                  : t("inventory:scan.count.saved", {
                      quantity: format(
                        result.line.countedQuantity ?? "0",
                        result.line.item.unit,
                      ),
                      item: [result.line.item.name, result.line.lot?.number]
                        .filter(Boolean)
                        .join(", "),
                      bin: placeName(place.bin),
                    }),
              });
              close();
            }}
          />
        </div>
      ) : place ? (
        <FloorSection
          title={placeName(place.bin)}
          detail={t("inventory:scan.count.atBin")}
        >
          <FloorPending query={lines} />
          {lines.data &&
            (rows.length === 0 ? (
              <FloorEmpty>{t("inventory:scan.count.binEmpty")}</FloorEmpty>
            ) : (
              <LineRows
                rows={rows}
                onPick={(line) => open(line.item, line.lot)}
              />
            ))}
          {lines.hasNextPage && (
            <Button
              variant="outline"
              className={PRIMARY_BUTTON}
              loading={lines.isFetchingNextPage}
              onClick={() => void lines.fetchNextPage()}
            >
              {t("inventory:counts.more")}
            </Button>
          )}
          <Button
            variant="outline"
            className={PRIMARY_BUTTON}
            onClick={() => {
              setNotice(null);
              setPlace(null);
            }}
          >
            <Undo2 aria-hidden />
            {t("inventory:scan.count.otherBin")}
          </Button>
        </FloorSection>
      ) : (
        <NextPlaces
          query={next}
          onPick={openPlace}
          onNoBin={() => openPlace(null)}
        />
      )}
    </div>
  );
}

function LineRows({
  rows,
  onPick,
}: {
  rows: readonly StockCountLine[];
  onPick: (line: StockCountLine) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const lotText = useLotText();
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((line) => (
        <li key={line.id}>
          <PickRow
            floor
            icon={line.lot ? <Barcode aria-hidden /> : <Package aria-hidden />}
            title={line.item.name}
            detail={
              line.lot
                ? `${stockItemCode(line.item)} · ${lotText(line.lot)}`
                : stockItemCode(line.item)
            }
            value={
              line.countedQuantity === null ? (
                <span className="font-normal text-muted-foreground">
                  {t("inventory:counts.lines.notCounted")}
                </span>
              ) : (
                format(line.countedQuantity, line.item.unit)
              )
            }
            onClick={() => onPick(line)}
          />
        </li>
      ))}
    </ul>
  );
}

/** Locations with something left to count, in the order of the walk. */
function NextPlaces({
  query,
  onPick,
  onNoBin,
}: {
  query: ReturnType<typeof useCountLines>;
  onPick: (bin: { id: string; code: string }) => void;
  onNoBin: () => void;
}) {
  const { t } = useTranslation();
  const rows = query.data?.pages.flatMap((page) => page.lines) ?? [];
  const bins = new Map<string, { bin: Place["bin"]; left: number }>();
  for (const line of rows) {
    const key = line.bin?.id ?? "none";
    const known = bins.get(key);
    if (known) known.left += 1;
    else bins.set(key, { bin: line.bin, left: 1 });
  }
  return (
    <FloorSection title={t("inventory:scan.count.next")}>
      <FloorPending query={query} />
      {query.data && rows.length === 0 && (
        <FloorEmpty>{t("inventory:scan.count.allDone")}</FloorEmpty>
      )}
      {bins.size > 0 && (
        <ul className="flex flex-col gap-2">
          {[...bins].map(([key, { bin, left }]) => (
            <li key={key}>
              <PickRow
                floor
                icon={<MapPin aria-hidden />}
                title={bin?.code ?? t("inventory:counts.noBin")}
                value={
                  // The last location of a page may go on in the next one.
                  query.hasNextPage ? undefined : (
                    <span className="font-normal text-muted-foreground">
                      {t("inventory:scan.count.left", { count: left })}
                    </span>
                  )
                }
                onClick={() => (bin ? onPick(bin) : onNoBin())}
              />
            </li>
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <Button
          variant="outline"
          className={PRIMARY_BUTTON}
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t("inventory:counts.more")}
        </Button>
      )}
      {!bins.has("none") && (
        <Button variant="outline" className={PRIMARY_BUTTON} onClick={onNoBin}>
          {t("inventory:scan.count.noBin")}
        </Button>
      )}
    </FloorSection>
  );
}
