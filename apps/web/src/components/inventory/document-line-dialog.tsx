import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type {
  LineInput,
  StockDocument,
  StockDocumentLine,
} from "@/fetchers/inventory/documents";
import { useDocumentActions } from "@/hooks/mutations/inventory/use-document-mutations";
import { toast } from "@/lib/toast";
import { OptionSelect } from "../maintenance/maintenance-common";
import { inventoryErrorText } from "./count-errors";
import {
  FormField,
  QuantityWithUnit,
  ReasonSelect,
  useChosenItem,
  useHasReasons,
} from "./document-fields";
import { BinPicker, StockItemPicker } from "./pickers";
import { isQuantity } from "./quantity";

/** Adds a line to a draft, or changes one. "Add another" keeps it open. */
export function DocumentLineDialog({
  workspaceId,
  document,
  line,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  document: StockDocument;
  /** Left out: a new line. */
  line?: StockDocumentLine | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { addLines, updateLine } = useDocumentActions(workspaceId, document.id);
  const hasReasons = useHasReasons(workspaceId);
  const [itemId, setItemId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [unitId, setUnitId] = useState<string | null>(null);
  const [direction, setDirection] = useState<"in" | "out">("in");
  // Undefined: the usual place, which the server picks.
  const [fromBinId, setFromBinId] = useState<string | null>();
  const [toBinId, setToBinId] = useState<string | null>();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const item = useChosenItem(workspaceId, itemId);

  const fill = (from: StockDocumentLine | null | undefined) => {
    setItemId(from?.item?.id ?? null);
    setQuantity(from?.entered?.quantity ?? from?.quantity ?? "");
    setUnitId(from?.entered?.unitId ?? null);
    setFromBinId(from ? (from.fromBin?.id ?? null) : undefined);
    setToBinId(from ? (from.toBin?.id ?? null) : undefined);
    setNote(from?.note ?? "");
    setError(null);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    fill(line);
    setDirection(line?.direction ?? "in");
    setReasonId(line?.reason?.id ?? null);
  }, [open, line?.id]);

  const { kind } = document;
  const adjusting = kind === "adjustment";
  const leaves =
    kind === "shipment" ||
    kind === "transfer" ||
    (adjusting && direction === "out");
  const arrives =
    kind === "receipt" ||
    kind === "transfer" ||
    (adjusting && direction === "in");
  const inSite = kind === "transfer" && !document.toSite;
  const pending = addLines.isPending || updateLine.isPending;
  const ready = Boolean(itemId && isQuantity(quantity));

  const save = async (another: boolean) => {
    if (!ready || pending) return;
    setError(null);
    const input: LineInput = {
      itemId: itemId ?? "",
      quantity,
      unitId,
      ...(adjusting ? { direction, reasonId } : {}),
      ...(leaves ? { fromBinId } : {}),
      ...(arrives ? { toBinId } : {}),
      note: note.trim() || null,
    };
    try {
      if (line) {
        await updateLine.mutateAsync({ lineId: line.id, ...input });
      } else {
        await addLines.mutateAsync([input]);
      }
      if (another) {
        toast.success(t("inventory:documents.line.added"));
        // Where it goes and the reason usually stay the same; where the next
        // item comes from does not.
        fill(null);
        setToBinId(toBinId);
      } else {
        onOpenChange(false);
      }
    } catch (caught) {
      setError(
        inventoryErrorText(caught, t("inventory:documents.toast.failed")),
      );
    }
  };

  const noBin = t("inventory:documents.line.noBin");
  const usual = t("inventory:documents.line.usualBin");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {line
                ? t("inventory:documents.line.editTitle")
                : t("inventory:documents.line.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("inventory:documents.line.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <FormField
              id={`${base}-item`}
              label={t("inventory:documents.line.item")}
            >
              <StockItemPicker
                id={`${base}-item`}
                workspaceId={workspaceId}
                siteId={document.site?.id}
                value={itemId}
                // A line made for an order stays that order's line.
                disabled={Boolean(line && document.source)}
                onChange={(next) => {
                  setItemId(next);
                  setUnitId(null);
                  if (!line) setFromBinId(undefined);
                }}
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              {adjusting && (
                <FormField
                  id={`${base}-direction`}
                  label={t("inventory:documents.adjust.mode")}
                >
                  <OptionSelect
                    id={`${base}-direction`}
                    value={direction}
                    options={[
                      {
                        value: "in",
                        label: t("inventory:documents.adjust.add"),
                      },
                      {
                        value: "out",
                        label: t("inventory:documents.adjust.remove"),
                      },
                    ]}
                    onChange={(next) => {
                      setDirection(next === "out" ? "out" : "in");
                      setReasonId(null);
                    }}
                  />
                </FormField>
              )}
              <FormField
                id={`${base}-quantity`}
                label={t("inventory:documents.line.quantity")}
                className={adjusting ? undefined : "sm:col-span-2"}
              >
                <QuantityWithUnit
                  workspaceId={workspaceId}
                  id={`${base}-quantity`}
                  itemUnit={item?.unit ?? null}
                  quantity={quantity}
                  unitId={unitId}
                  onQuantityChange={setQuantity}
                  onUnitChange={setUnitId}
                />
              </FormField>
              {leaves && (
                <FormField
                  id={`${base}-from`}
                  label={t("inventory:documents.line.from")}
                  className={arrives ? undefined : "sm:col-span-2"}
                >
                  <BinPicker
                    id={`${base}-from`}
                    workspaceId={workspaceId}
                    siteId={document.site?.id ?? null}
                    itemId={itemId}
                    unitCode={item?.unit.code}
                    value={fromBinId ?? null}
                    noneLabel={fromBinId === undefined ? usual : noBin}
                    onChange={setFromBinId}
                  />
                </FormField>
              )}
              {arrives && (
                <FormField
                  id={`${base}-to`}
                  label={t("inventory:documents.line.to")}
                  className={leaves ? undefined : "sm:col-span-2"}
                >
                  <BinPicker
                    id={`${base}-to`}
                    workspaceId={workspaceId}
                    siteId={document.toSite?.id ?? document.site?.id ?? null}
                    value={toBinId ?? null}
                    noneLabel={toBinId === undefined && !inSite ? usual : noBin}
                    onChange={setToBinId}
                  />
                </FormField>
              )}
            </div>
            {adjusting && hasReasons && (
              <FormField
                id={`${base}-reason`}
                label={t("inventory:documents.line.reason")}
              >
                <ReasonSelect
                  workspaceId={workspaceId}
                  id={`${base}-reason`}
                  value={reasonId}
                  onChange={setReasonId}
                  scrap={direction === "out"}
                />
              </FormField>
            )}
            <FormField
              id={`${base}-note`}
              label={
                adjusting && !hasReasons
                  ? t("inventory:documents.line.why")
                  : t("inventory:documents.line.noteOptional")
              }
            >
              <Textarea
                id={`${base}-note`}
                value={note}
                maxLength={4000}
                onChange={(event) => setNote(event.target.value)}
              />
            </FormField>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("inventory:documents.cancel")}
            </Button>
            {!line && (
              <Button
                type="button"
                variant="outline"
                disabled={!ready || pending}
                onClick={() => void save(true)}
              >
                {t("inventory:documents.line.saveAndAdd")}
              </Button>
            )}
            <Button type="submit" disabled={!ready} loading={pending}>
              {line
                ? t("inventory:documents.save")
                : t("inventory:documents.line.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
