import { ArrowDown, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { Button } from "@/components/ui/button";
import type { FloorBin, FloorItem } from "@/fetchers/inventory/counts";
import { useMoveStockOrQueue } from "@/hooks/mutations/inventory/use-count-mutations";
import {
  useFloorBin,
  useFloorItem,
} from "@/hooks/queries/inventory/use-counts";
import {
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "../lots/lot-fields";
import { sumLots } from "../lots/lot-lines";
import { inventoryErrorText, useSubmissionKey } from "./count-errors";
import { useCountProblemText } from "./count-problems";
import { stockItemCode } from "./pickers";
import { isQuantity, useFormatQuantity } from "./quantity";
import { QuantityPad, showWhole } from "./quantity-pad";
import type { FloorLot } from "./scan-choices";
import {
  FloorEmpty,
  FloorPending,
  FloorScanField,
  FloorSection,
  HiddenNote,
  ItemRows,
  type Notice,
  NoticeBar,
  PlaceRows,
  PRIMARY_BUTTON,
} from "./scan-floor";

/** A place stock is in; `bin` null is at the site, in no location. */
export type MovePlace = {
  site: { id: string; name: string };
  bin: Pick<FloorBin, "id" | "code"> | null;
};
/** A batch or serial number that moves. */
type MoveLot = { id: string; number: string };
export type MoveStart = {
  from?: MovePlace;
  item?: FloorItem;
  lot?: MoveLot | null;
};

const placeOf = (bin: FloorBin): MovePlace => ({ site: bin.site, bin });
const samePlace = (a: MovePlace, b: MovePlace) =>
  a.site.id === b.site.id && a.bin?.id === b.bin?.id;

/**
 * Moves stock from one location to another in a few scans, in any order: the
 * first location is where it comes from, the next where it goes.
 */
export function ScanMove({
  workspaceId,
  start,
}: {
  workspaceId: string;
  start: MoveStart;
}) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const problemText = useCountProblemText();
  const move = useMoveStockOrQueue(workspaceId);
  const preflight = usePreflight();
  const submission = useSubmissionKey();
  const [from, setFrom] = useState<MovePlace | null>(start.from ?? null);
  const [to, setTo] = useState<MovePlace | null>(null);
  const [item, setItem] = useState<FloorItem | null>(start.item ?? null);
  const [quantity, setQuantity] = useState("");
  /** Scanned or tapped: one batch, or serial numbers one after the other. */
  const [scanned, setScanned] = useState<MoveLot[]>(
    start.lot ? [start.lot] : [],
  );
  const [lines, setLines] = useState<LotLine[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);

  const fromBin = useFloorBin(
    workspaceId,
    from?.bin && !item ? from.bin.id : null,
  );
  const places = useFloorItem(workspaceId, item ? item.id : null);
  // With a scanned number only where that one is.
  const offered = useMemo(
    () =>
      (places.data?.places ?? []).filter(
        (place) =>
          scanned.length === 0 ||
          scanned.some((lot) => lot.id === place.lot?.id),
      ),
    [places.data, scanned],
  );
  const known = Boolean(places.data && !places.data.more);
  // A scanned number that lies in one place needs no question.
  useEffect(() => {
    const [first] = offered;
    if (from || scanned.length === 0 || !known || !first) return;
    if (offered.every((place) => samePlace(place, first))) {
      setFrom({ site: first.site, bin: first.bin });
    }
  }, [from, scanned, known, offered]);
  const tracked = item?.tracking === "batch" || item?.tracking === "serial";
  const serials = item?.tracking === "serial" && scanned.length > 0;
  const moving = serials ? String(scanned.length) : quantity;
  const lots: LotLine[] =
    scanned.length > 0
      ? scanned.map((lot) => ({
          lotId: lot.id,
          number: lot.number,
          quantity: serials ? "1" : moving,
        }))
      : lines;
  const complete =
    isQuantity(moving) && (!tracked || lotsComplete(moving, lots, "out"));
  const held = from && offered.filter((place) => samePlace(place, from));
  // What is there of it: added up over its lots, null when hidden.
  const here = held?.length
    ? held.some((place) => place.onHand === null)
      ? null
      : sumLots(held.map((place) => ({ quantity: place.onHand ?? "0" })))
    : undefined;
  const noBin = t("inventory:counts.noBin");
  const nameOf = (place: MovePlace) => place.bin?.code ?? noBin;
  const ready = Boolean(item && from && to);
  const error = (text: string) => setNotice({ tone: "error", text });

  const clearItem = () => {
    setItem(null);
    setScanned([]);
    setLines([]);
    setQuantity("");
  };
  const chooseItem = (next: FloorItem, lot: MoveLot | null = null) => {
    setNotice(null);
    if (!next.stocked) {
      error(t("inventory:scan.move.notStocked", { item: next.name }));
      return;
    }
    setItem(next);
    setScanned(lot ? [lot] : []);
    setLines([]);
    setQuantity("");
  };
  const chooseLot = ({ item: next, ...lot }: FloorLot) => {
    if (next.id !== item?.id || next.tracking !== "serial") {
      chooseItem(next, lot);
      return;
    }
    if (
      from &&
      known &&
      !places.data?.places.some(
        (place) => samePlace(place, from) && place.lot?.id === lot.id,
      )
    ) {
      error(
        t("inventory:scan.move.notThere", {
          number: lot.number,
          place: nameOf(from),
        }),
      );
      return;
    }
    // The next serial number of the same item goes along.
    setNotice(null);
    setScanned((current) =>
      current.some((known) => known.id === lot.id)
        ? current
        : [...current, lot],
    );
  };
  const chooseFrom = (place: MovePlace, lot?: MoveLot | null) => {
    setNotice(null);
    if (lot) {
      // Those scanned that are there too stay.
      setScanned((current) => {
        const there = current.filter((one) =>
          offered.some(
            (row) => samePlace(row, place) && row.lot?.id === one.id,
          ),
        );
        return there.length > 0 ? there : [lot];
      });
    }
    setLines([]);
    setFrom(place);
    setTo((current) => (current && samePlace(current, place) ? null : current));
  };
  const chooseTo = (place: MovePlace) => {
    setNotice(null);
    if (from && samePlace(from, place)) {
      error(t("inventory:scan.move.samePlace"));
    } else if (from && from.site.id !== place.site.id) {
      error(
        t("inventory:scan.move.otherSite", {
          code: nameOf(place),
          site: place.site.name,
        }),
      );
    } else {
      setTo(place);
    }
  };
  const onBin = (bin: FloorBin) =>
    from ? chooseTo(placeOf(bin)) : chooseFrom(placeOf(bin));

  const submit = () => {
    if (!item || !from || !to || !complete) return;
    setNotice(null);
    const what = {
      itemId: item.id,
      siteId: from.site.id,
      fromBinId: from.bin?.id ?? null,
      toBinId: to.bin?.id ?? null,
      quantity: moving,
      ...(tracked ? { lots: lotInputs(lots) } : {}),
    };
    const idempotencyKey = submission.keyFor(JSON.stringify(what));
    preflight
      .run(async (acknowledgedWarnings) => {
        const where = {
          quantity: format(moving, item.unit),
          item: item.name,
          from: nameOf(from),
          to: nameOf(to),
        };
        const sent = await move.mutateAsync({
          ...what,
          acknowledgedWarnings,
          idempotencyKey,
          summary: t("inventory:scan.move.queued", where),
        });
        submission.settle();
        navigator.vibrate?.(60);
        setNotice({
          tone: "success",
          text: sent.queued
            ? `${t("inventory:scan.move.queued", where)} ${t("inventory:savedOnDevice")}`
            : t("inventory:scan.move.done", {
                ...where,
                number: sent.data.number,
              }),
        });
        // The next one usually leaves the same place.
        clearItem();
        setTo(null);
        return sent;
      })
      .catch((caught: unknown) => {
        submission.settle(caught);
        error(inventoryErrorText(caught, t("inventory:scan.move.failed")));
      });
  };

  const label = !from
    ? t("inventory:scan.move.scanFrom")
    : !item
      ? t("inventory:scan.move.scanItem")
      : !to
        ? t("inventory:scan.move.scanTo")
        : t("inventory:scan.move.scanChange");

  return (
    <div className="flex flex-col gap-5">
      <FloorScanField
        workspaceId={workspaceId}
        label={label}
        hint={!from && !item ? t("inventory:scan.move.anyOrder") : undefined}
        onBin={onBin}
        onItem={(next) => chooseItem(next)}
        onLot={chooseLot}
        onNotice={setNotice}
        onRestore={setQuantity}
        blocked={ready && quantity !== ""}
      />
      <NoticeBar notice={notice} />

      {(from || item) && (
        <div className="flex flex-col gap-2">
          {item && (
            <Slot
              label={t("inventory:scan.move.item")}
              title={item.name}
              detail={stockItemCode(item)}
              clear={t("inventory:scan.move.clearItem")}
              onClear={clearItem}
            />
          )}
          {scanned.length > 0 && (
            <Slot
              label={
                serials ? t("lots:fields.serials") : t("lots:fields.batch")
              }
              title={scanned.map((lot) => lot.number).join(", ")}
              detail={
                serials ? t("inventory:scan.move.moreSerials") : undefined
              }
              clear={t("inventory:scan.move.clearLots")}
              onClear={() => {
                setScanned([]);
                setLines([]);
              }}
            />
          )}
          {from && (
            <Slot
              label={t("inventory:scan.move.from")}
              title={nameOf(from)}
              detail={
                here !== undefined && item
                  ? here === null
                    ? t("inventory:scan.hidden")
                    : t("inventory:scan.move.holds", {
                        quantity: format(here, item.unit),
                      })
                  : from.site.name
              }
              clear={t("inventory:scan.move.clearFrom")}
              onClear={() => {
                setFrom(null);
                setTo(null);
              }}
            />
          )}
          {to && (
            <>
              <ArrowDown
                aria-hidden
                className="size-5 self-center text-muted-foreground"
              />
              <Slot
                label={t("inventory:scan.move.to")}
                title={nameOf(to)}
                detail={to.site.name}
                clear={t("inventory:scan.move.clearTo")}
                onClear={() => setTo(null)}
              />
            </>
          )}
        </div>
      )}

      {from && !item && from.bin && (
        <FloorSection title={t("inventory:scan.move.pickItem")}>
          <FloorPending query={fromBin} />
          {fromBin.data &&
            (fromBin.data.stock.length === 0 ? (
              <FloorEmpty>{t("inventory:scan.lookup.binEmpty")}</FloorEmpty>
            ) : (
              <>
                <ItemRows stock={fromBin.data.stock} onPick={chooseItem} />
                <HiddenNote
                  quantities={fromBin.data.stock.map((row) => row.onHand)}
                />
              </>
            ))}
        </FloorSection>
      )}

      {item && !from && (
        <FloorSection title={t("inventory:scan.move.pickFrom")}>
          <FloorPending query={places} />
          {places.data &&
            (offered.length === 0 ? (
              <FloorEmpty>{t("inventory:scan.lookup.itemEmpty")}</FloorEmpty>
            ) : (
              <>
                <PlaceRows
                  places={offered}
                  unit={item.unit}
                  onPick={(place) => chooseFrom(place, place.lot)}
                />
                <HiddenNote quantities={offered.map((place) => place.onHand)} />
              </>
            ))}
        </FloorSection>
      )}

      {item && from?.bin && !to && (
        <Button
          variant="outline"
          className={PRIMARY_BUTTON}
          onClick={() => chooseTo({ site: from.site, bin: null })}
        >
          {t("inventory:scan.move.toNoBin")}
        </Button>
      )}

      {ready && item && (
        <form
          ref={showWhole}
          className="flex scroll-mb-4 flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {!serials && (
            <QuantityPad
              id={`${id}-quantity`}
              label={t("inventory:scan.move.quantity")}
              value={quantity}
              onChange={setQuantity}
              decimals={item.decimals}
              unit={item.unit}
            />
          )}
          {!serials && here && isQuantity(here) && (
            <Button
              type="button"
              variant="outline"
              className={PRIMARY_BUTTON}
              onClick={() => setQuantity(here)}
            >
              {t("inventory:scan.move.all", {
                quantity: format(here, item.unit),
              })}
            </Button>
          )}
          {tracked && scanned.length === 0 && isQuantity(quantity) && (
            <LotLinesField
              workspaceId={workspaceId}
              itemId={item.id}
              siteId={from?.site.id ?? null}
              binId={from?.bin?.id ?? "none"}
              direction="out"
              moving
              quantity={quantity}
              value={lines}
              onChange={setLines}
            />
          )}
          <Button
            type="submit"
            className={PRIMARY_BUTTON}
            disabled={!complete}
            loading={preflight.pending}
          >
            {isQuantity(moving)
              ? t("inventory:scan.move.submitQuantity", {
                  quantity: format(moving, item.unit),
                })
              : t("inventory:scan.move.submit")}
          </Button>
        </form>
      )}
      <PreflightDialog {...preflight.dialogProps} describe={problemText} />
    </div>
  );
}

/** One answer given so far, with a large button to take it back. */
function Slot({
  label,
  title,
  detail,
  clear,
  onClear,
}: {
  label: string;
  title: ReactNode;
  detail?: ReactNode;
  clear: string;
  onClear: () => void;
}) {
  return (
    <div className="flex min-h-16 min-w-0 items-center gap-2 rounded-lg border border-border bg-card py-2 ps-4 pe-1">
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-sm">{label}</p>
        <p className="break-words font-semibold text-base leading-snug">
          {title}
        </p>
        {detail && (
          <p className="break-words text-muted-foreground text-sm">{detail}</p>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        className="size-14 shrink-0 sm:size-14"
        aria-label={clear}
        title={clear}
        onClick={onClear}
      >
        <X aria-hidden className="size-5" />
      </Button>
    </div>
  );
}
