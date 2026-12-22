import { addDecimal } from "@margaya/apps";
import { CircleAlert, Info } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  CountEntryInput,
  CountEntryResult,
} from "@/fetchers/inventory/counts";
import { useRecordCountEntry } from "@/hooks/mutations/inventory/use-count-mutations";
import { SCAN_TARGET_ATTRIBUTE } from "@/hooks/use-wedge-scan";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import {
  type AlreadyCounted,
  inventoryErrorText,
  readAlreadyCounted,
  readUnknownLot,
  useSubmissionKey,
} from "./count-errors";
import { QuantityInput } from "./pickers";
import { isQuantity, useFormatQuantity } from "./quantity";
import { QuantityPad, showWhole } from "./quantity-pad";

export type CountEntryPlace = {
  item: {
    id: string;
    number: string;
    revision: string;
    name: string;
    unit: string;
    decimals: number;
    tracking: string;
  };
  /** Null: at the site, in no bin. */
  bin: { id: string; code: string } | null;
  /** The batch or serial number, when it is known already. */
  lot?: { id: string; number: string } | null;
};

/**
 * What was counted of one item in one place. When the place has a result
 * already, it asks: add to it (the same item on two shelves), or replace it.
 * An item in batches or with serial numbers is counted number by number.
 */
export function CountEntry({
  workspaceId,
  countId,
  place,
  quantity,
  onQuantityChange,
  listed,
  floor = false,
  onSaved,
  onCancel,
}: {
  workspaceId: string;
  countId: string;
  place: CountEntryPlace;
  /** Held by the parent, so a scan can put a half-typed number back. */
  quantity: string;
  onQuantityChange: (value: string) => void;
  /** False: not on the count's list for this bin yet. Null: not known. */
  listed: boolean | null;
  floor?: boolean;
  /** Null: saved on this device, sent once the connection is back. */
  onSaved: (result: CountEntryResult | null) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const record = useRecordCountEntry(workspaceId, countId);
  const submission = useSubmissionKey();
  const [asked, setAsked] = useState<AlreadyCounted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [number, setNumber] = useState("");
  /** A number nobody knows yet: a slip of the pen, or a new one. */
  const [unknown, setUnknown] = useState<string | null>(null);
  const [expiresOn, setExpiresOn] = useState("");
  const { item, bin, lot } = place;
  const serial = item.tracking === "serial";
  const asksLot = !lot && (serial || item.tracking === "batch");
  const named = !asksLot || Boolean(number.trim());
  const valid = isQuantity(quantity, true) && named;

  const send = async (
    mode: CountEntryInput["mode"],
    { value = quantity, newLot = false } = {},
  ) => {
    if (!isQuantity(value, true) || !named || record.isPending) return;
    setError(null);
    const body = {
      itemId: item.id,
      binId: bin?.id ?? null,
      quantity: value,
      mode,
      ...(lot
        ? { lot: { lotId: lot.id } }
        : asksLot
          ? {
              lot: {
                lotNumber: number.trim(),
                ...(newLot ? { newLot, expiresOn: expiresOn || null } : {}),
              },
            }
          : {}),
    };
    try {
      const sent = await record.mutateAsync({
        ...body,
        idempotencyKey: submission.keyFor(JSON.stringify(body)),
        summary: [
          [item.number, item.revision].filter(Boolean).join(" "),
          bin ? bin.code : t("inventory:counts.noBin"),
          value,
        ].join(" · "),
      });
      submission.settle();
      onSaved(sent.data);
    } catch (caught) {
      submission.settle(caught);
      const before = readAlreadyCounted(caught);
      const notKnown = readUnknownLot(caught);
      if (before?.countedQuantity) setAsked(before);
      else if (notKnown) setUnknown(notKnown);
      else {
        if (mode === "add" && caught instanceof HttpError) {
          // Refused because stock moved: the next number is the whole place
          // counted again, so the part typed now must not be one tap away.
          onQuantityChange("");
          setAsked(null);
        }
        setError(
          inventoryErrorText(caught, t("inventory:counts.entry.failed")),
        );
      }
    }
  };
  const change = (value: string) => {
    onQuantityChange(value);
    setAsked(null);
    setError(null);
  };
  const found = (value: "1" | "0") => {
    change(value);
    void send("first", { value });
  };
  const size = floor ? "xl" : "default";
  const tall = floor ? "h-14 w-full sm:h-14" : undefined;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void send("first");
      }}
    >
      <div className="min-w-0">
        <p className="font-mono text-muted-foreground text-sm">
          {[item.number, item.revision].filter(Boolean).join(" ")}
          {" · "}
          {bin ? bin.code : t("inventory:counts.noBin")}
          {lot && (
            <span className="break-all">
              {" · "}
              {lot.number}
            </span>
          )}
        </p>
        <p className="break-words font-semibold text-lg leading-snug">
          {item.name}
        </p>
      </div>
      {listed === false && (
        <p className="flex items-start gap-2 text-muted-foreground text-sm">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {t("inventory:counts.entry.notListed")}
        </p>
      )}
      {asksLot && (
        <div className="space-y-1.5">
          <label
            htmlFor={`${id}-lot`}
            className={cn("font-medium", floor ? "text-base" : "text-sm")}
          >
            {serial
              ? t("inventory:counts.entry.serial")
              : t("lots:fields.number")}
          </label>
          {/* Its label can be scanned straight into the field. */}
          <span className="block" {...{ [SCAN_TARGET_ATTRIBUTE]: "" }}>
            <Input
              id={`${id}-lot`}
              autoFocus={!floor}
              value={number}
              maxLength={100}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => {
                setNumber(event.target.value);
                setUnknown(null);
                setAsked(null);
                setError(null);
              }}
              onKeyDown={(event) => {
                // A scanner ends with Enter; the quantity comes next.
                if (event.key === "Enter") event.preventDefault();
              }}
              className={cn(
                "font-mono",
                floor &&
                  "h-14 text-lg sm:text-lg [&_[data-slot=input]]:h-full sm:[&_[data-slot=input]]:h-full",
              )}
            />
          </span>
        </div>
      )}
      {serial ? null : floor ? (
        <QuantityPad
          id={`${id}-quantity`}
          label={t("inventory:counts.entry.quantity")}
          value={quantity}
          onChange={change}
          decimals={item.decimals}
          unit={item.unit}
        />
      ) : (
        <div className="space-y-1.5">
          <label htmlFor={`${id}-quantity`} className="font-medium text-sm">
            {t("inventory:counts.entry.quantity")}
          </label>
          <QuantityInput
            id={`${id}-quantity`}
            autoFocus={!asksLot}
            value={quantity}
            onChange={change}
            unitCode={item.unit}
            decimals={item.decimals}
            onEnter={() => void send("first")}
          />
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 text-destructive-foreground text-sm"
        >
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      {unknown ? (
        <div
          ref={showWhole}
          role="alert"
          className="flex scroll-mb-8 flex-col gap-3 rounded-lg border border-warning/40 bg-warning/8 p-3"
        >
          <p className="break-words text-sm">
            {serial
              ? t("inventory:counts.entry.unknownSerial", { number: unknown })
              : t("inventory:counts.entry.unknownBatch", { number: unknown })}
          </p>
          <div className="space-y-1.5">
            <label htmlFor={`${id}-expires`} className="font-medium text-sm">
              {t("inventory:counts.entry.expiresOn")}
            </label>
            <Input
              id={`${id}-expires`}
              type="date"
              value={expiresOn}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              type="button"
              size={size}
              className={tall}
              loading={record.isPending}
              onClick={() => void send("first", { newLot: true })}
            >
              {t("inventory:counts.entry.addNew")}
            </Button>
            <Button
              type="button"
              size={size}
              variant="outline"
              className={tall}
              disabled={record.isPending}
              onClick={() => setUnknown(null)}
            >
              {t("inventory:counts.entry.changeNumber")}
            </Button>
          </div>
        </div>
      ) : asked?.countedQuantity ? (
        <div
          ref={showWhole}
          role="alert"
          className="flex scroll-mb-8 flex-col gap-3 rounded-lg border border-warning/40 bg-warning/8 p-3"
        >
          <p className="text-sm">
            {asked.countedBy && asked.countedAt
              ? t("inventory:counts.entry.alreadyBy", {
                  quantity: format(asked.countedQuantity, item.unit),
                  name: asked.countedBy.name,
                  date: formatDateTime(asked.countedAt, i18n.language),
                })
              : t("inventory:counts.entry.already", {
                  quantity: format(asked.countedQuantity, item.unit),
                })}
          </p>
          <div className={cn("grid gap-2", !serial && "sm:grid-cols-2")}>
            {/* A serial number is one piece: there is nothing to add. */}
            {!serial && (
              <Button
                type="button"
                size={size}
                className={tall}
                loading={record.isPending && record.variables?.mode === "add"}
                disabled={record.isPending}
                onClick={() => void send("add")}
              >
                {t("inventory:counts.entry.add", {
                  total: format(
                    addDecimal(asked.countedQuantity, quantity),
                    item.unit,
                  ),
                })}
              </Button>
            )}
            <Button
              type="button"
              size={size}
              variant="outline"
              className={tall}
              loading={record.isPending && record.variables?.mode === "replace"}
              disabled={record.isPending}
              onClick={() => void send("replace")}
            >
              {t("inventory:counts.entry.replace", {
                total: format(quantity, item.unit),
              })}
            </Button>
          </div>
        </div>
      ) : serial ? (
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            size={size}
            className={cn(tall, "col-span-2")}
            disabled={!named}
            loading={record.isPending && quantity === "1"}
            onClick={() => found("1")}
          >
            {t("inventory:counts.entry.there")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size={size}
            className={tall}
            onClick={onCancel}
          >
            {t("inventory:counts.entry.cancel")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size={size}
            className={tall}
            disabled={!named}
            loading={record.isPending && quantity === "0"}
            onClick={() => found("0")}
          >
            {t("inventory:counts.entry.notThere")}
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
          <Button
            type="button"
            variant="outline"
            size={size}
            className={floor ? "h-14 sm:h-14" : undefined}
            onClick={onCancel}
          >
            {t("inventory:counts.entry.cancel")}
          </Button>
          <Button
            type="submit"
            size={size}
            className={tall}
            disabled={!valid}
            loading={record.isPending}
          >
            {valid
              ? t("inventory:counts.entry.saveQuantity", {
                  quantity: format(quantity, item.unit),
                })
              : t("inventory:counts.entry.save")}
          </Button>
        </div>
      )}
    </form>
  );
}
