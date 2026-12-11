import { addDecimal } from "@margaya/apps";
import { CircleAlert, Info } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type {
  CountEntryInput,
  CountEntryResult,
} from "@/fetchers/inventory/counts";
import { useRecordCountEntry } from "@/hooks/mutations/inventory/use-count-mutations";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import {
  type AlreadyCounted,
  inventoryErrorText,
  readAlreadyCounted,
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
  };
  /** Null: at the site, in no bin. */
  bin: { id: string; code: string } | null;
};

/**
 * What was counted of one item in one place. When the place has a result
 * already, it asks: add to it (the same item on two shelves), or replace it.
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
  onSaved: (result: CountEntryResult) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const record = useRecordCountEntry(workspaceId, countId);
  const submission = useSubmissionKey();
  const [asked, setAsked] = useState<AlreadyCounted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { item, bin } = place;
  const valid = isQuantity(quantity, true);

  const send = async (mode: CountEntryInput["mode"]) => {
    if (!valid || record.isPending) return;
    setError(null);
    try {
      const result = await record.mutateAsync({
        itemId: item.id,
        binId: bin?.id ?? null,
        quantity,
        mode,
        idempotencyKey: submission.keyFor(`${mode}|${quantity}`),
      });
      submission.settle();
      onSaved(result);
    } catch (caught) {
      submission.settle(caught);
      const before = readAlreadyCounted(caught);
      if (before?.countedQuantity) setAsked(before);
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
      {floor ? (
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
            autoFocus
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
      {asked?.countedQuantity ? (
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
          <div className="grid gap-2 sm:grid-cols-2">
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
