import { ArrowDown, X } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { Button } from "@/components/ui/button";
import type { FloorBin, FloorItem } from "@/fetchers/inventory/counts";
import { useMoveStock } from "@/hooks/mutations/inventory/use-count-mutations";
import {
  useFloorBin,
  useFloorItem,
} from "@/hooks/queries/inventory/use-counts";
import { inventoryErrorText, useSubmissionKey } from "./count-errors";
import { useCountProblemText } from "./count-problems";
import { stockItemCode } from "./pickers";
import { isQuantity, useFormatQuantity } from "./quantity";
import { QuantityPad, showWhole } from "./quantity-pad";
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
export type MoveStart = { from?: MovePlace; item?: FloorItem };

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
  const move = useMoveStock(workspaceId);
  const preflight = usePreflight();
  const submission = useSubmissionKey();
  const [from, setFrom] = useState<MovePlace | null>(start.from ?? null);
  const [to, setTo] = useState<MovePlace | null>(null);
  const [item, setItem] = useState<FloorItem | null>(start.item ?? null);
  const [quantity, setQuantity] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);

  const fromBin = useFloorBin(
    workspaceId,
    from?.bin && !item ? from.bin.id : null,
  );
  const places = useFloorItem(workspaceId, item ? item.id : null);
  const here = from
    ? places.data?.places.find((place) => samePlace(place, from))
    : undefined;
  const noBin = t("inventory:counts.noBin");
  const nameOf = (place: MovePlace) => place.bin?.code ?? noBin;
  const ready = Boolean(item && from && to);
  const error = (text: string) => setNotice({ tone: "error", text });

  const chooseItem = (next: FloorItem) => {
    setNotice(null);
    if (!next.stocked) {
      error(t("inventory:scan.move.notStocked", { item: next.name }));
      return;
    }
    setItem(next);
    setQuantity("");
  };
  const chooseFrom = (place: MovePlace) => {
    setNotice(null);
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
    if (!item || !from || !to || !isQuantity(quantity)) return;
    setNotice(null);
    const what = {
      itemId: item.id,
      siteId: from.site.id,
      fromBinId: from.bin?.id ?? null,
      toBinId: to.bin?.id ?? null,
      quantity,
    };
    const idempotencyKey = submission.keyFor(JSON.stringify(what));
    preflight
      .run(async (acknowledgedWarnings) => {
        const result = await move.mutateAsync({
          ...what,
          acknowledgedWarnings,
          idempotencyKey,
        });
        submission.settle();
        navigator.vibrate?.(60);
        setNotice({
          tone: "success",
          text: t("inventory:scan.move.done", {
            quantity: format(quantity, item.unit),
            item: item.name,
            from: nameOf(from),
            to: nameOf(to),
            number: result.number,
          }),
        });
        // The next one usually leaves the same place.
        setItem(null);
        setTo(null);
        setQuantity("");
        return result;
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
        onItem={chooseItem}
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
              onClear={() => {
                setItem(null);
                setQuantity("");
              }}
            />
          )}
          {from && (
            <Slot
              label={t("inventory:scan.move.from")}
              title={nameOf(from)}
              detail={
                here && item
                  ? here.onHand === null
                    ? t("inventory:scan.hidden")
                    : t("inventory:scan.move.holds", {
                        quantity: format(here.onHand, item.unit),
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
            (places.data.places.length === 0 ? (
              <FloorEmpty>{t("inventory:scan.lookup.itemEmpty")}</FloorEmpty>
            ) : (
              <>
                <PlaceRows
                  places={places.data.places}
                  unit={item.unit}
                  onPick={chooseFrom}
                />
                <HiddenNote
                  quantities={places.data.places.map((place) => place.onHand)}
                />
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
          <QuantityPad
            id={`${id}-quantity`}
            label={t("inventory:scan.move.quantity")}
            value={quantity}
            onChange={setQuantity}
            decimals={item.decimals}
            unit={item.unit}
          />
          {here?.onHand && isQuantity(here.onHand) && (
            <Button
              type="button"
              variant="outline"
              className={PRIMARY_BUTTON}
              onClick={() => setQuantity(here.onHand ?? "")}
            >
              {t("inventory:scan.move.all", {
                quantity: format(here.onHand, item.unit),
              })}
            </Button>
          )}
          <Button
            type="submit"
            className={PRIMARY_BUTTON}
            disabled={!isQuantity(quantity)}
            loading={preflight.pending}
          >
            {isQuantity(quantity)
              ? t("inventory:scan.move.submitQuantity", {
                  quantity: format(quantity, item.unit),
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
