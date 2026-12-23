import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { CountEntryResult } from "@/fetchers/inventory/counts";
import { CountEntry, type CountEntryPlace } from "./count-entry";
import { BinPicker, StockItemPicker } from "./pickers";

export type CountEntryTarget = {
  item: CountEntryPlace["item"] | null;
  bin: CountEntryPlace["bin"];
  /** A batch or serial number that was scanned. */
  lot?: CountEntryPlace["lot"];
};

/**
 * Records one result on the count page: for a scanned item, or for an item
 * that is not on the list, chosen here together with where it was found.
 */
export function CountEntryDialog({
  workspaceId,
  countId,
  siteId,
  target,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  countId: string;
  siteId: string;
  /** Null: closed. */
  target: CountEntryTarget | null;
  onClose: () => void;
  /** Null: saved on this device, sent once the connection is back. */
  onSaved: (result: CountEntryResult | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [item, setItem] = useState<CountEntryPlace["item"] | null>(null);
  const [bin, setBin] = useState<CountEntryPlace["bin"]>(null);
  /** The location is chosen, or the person said that there is none. */
  const [placed, setPlaced] = useState(false);
  const [quantity, setQuantity] = useState("");

  useEffect(() => {
    if (!target) return;
    setItem(target.item);
    setBin(target.bin);
    setPlaced(Boolean(target.bin));
    setQuantity("");
  }, [target]);

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("inventory:counts.entry.title")}</DialogTitle>
          <DialogDescription>
            {t("inventory:counts.entry.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4 pb-6">
          {!target?.item && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-item`}>
                {t("inventory:counts.entry.item")}
              </Label>
              <StockItemPicker
                id={`${id}-item`}
                workspaceId={workspaceId}
                siteId={siteId}
                value={item?.id ?? null}
                onChange={(_, chosen) => {
                  setQuantity("");
                  setItem(
                    chosen && {
                      id: chosen.id,
                      number: chosen.number,
                      revision: chosen.revision,
                      name: chosen.name,
                      unit: chosen.unit.code,
                      decimals: chosen.unit.decimals,
                      tracking: chosen.tracking,
                    },
                  );
                }}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-bin`}>
              {t("inventory:counts.entry.bin")}
            </Label>
            <BinPicker
              id={`${id}-bin`}
              workspaceId={workspaceId}
              siteId={siteId}
              value={bin?.id ?? null}
              noneLabel={placed ? t("inventory:counts.noBin") : undefined}
              onChange={(_, chosen) => {
                setBin(chosen && { id: chosen.id, code: chosen.code });
                setPlaced(true);
              }}
            />
            {!placed && (
              // Asked, never assumed: a result saved without its location
              // would correct the wrong stock.
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPlaced(true)}
              >
                {t("inventory:counts.entry.noBin")}
              </Button>
            )}
          </div>
          {item && placed && (
            <CountEntry
              // Another place is another result: no question carries over.
              key={`${item.id}|${bin?.id ?? ""}|${target?.lot?.id ?? ""}`}
              workspaceId={workspaceId}
              countId={countId}
              place={{ item, bin, lot: target?.lot }}
              quantity={quantity}
              onQuantityChange={setQuantity}
              listed={null}
              onCancel={onClose}
              onSaved={onSaved}
            />
          )}
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
