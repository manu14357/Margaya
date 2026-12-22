import { useEffect, useId, useRef, useState } from "react";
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
import { useMoveStock } from "@/hooks/mutations/inventory/use-count-mutations";
import { useAdjustStock } from "@/hooks/mutations/inventory/use-document-mutations";
import { useInventorySettings } from "@/hooks/queries/inventory/use-documents";
import { toast } from "@/lib/toast";
import {
  type LotLine,
  LotLinesField,
  LotPicker,
  lotInputs,
  lotsComplete,
} from "../lots/lot-fields";
import { OptionSelect } from "../maintenance/maintenance-common";
import { submissionKey } from "./count-errors";
import {
  FormField,
  QuantityWithUnit,
  ReasonSelect,
  useChosenItem,
  useFormSite,
  useHasReasons,
  useOwnQuantity,
} from "./document-fields";
import { BinPicker, SitePicker, StockItemPicker } from "./pickers";
import { isQuantity } from "./quantity";
import { useStockPosting } from "./use-stock-posting";

// One-step stock changes: move between two locations of a site, and add,
// take away or set a quantity. Both leave a document behind.

export type StockDefaults = {
  itemId?: string | null;
  siteId?: string | null;
  binId?: string | null;
  /** Adjusting: start with taking this lot out. */
  lotId?: string | null;
  /** Adjusting: how much, when the caller knows (one serial unit is 1). */
  quantity?: string;
};

type DialogProps = {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaults?: StockDefaults;
};

/** A key for this form, renewed whenever what it would send changes. */
function useSubmissionKey(content: string) {
  const ref = useRef({ content: "", key: "" });
  return () => {
    if (ref.current.content !== content || !ref.current.key) {
      ref.current = { content, key: submissionKey() };
    }
    return ref.current.key;
  };
}

export function MoveStockDialog({
  workspaceId,
  open,
  onOpenChange,
  defaults,
}: DialogProps) {
  const { t } = useTranslation();
  const base = useId();
  const move = useMoveStock(workspaceId);
  const posting = useStockPosting(workspaceId);
  const [itemId, setItemId] = useState<string | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [fromBinId, setFromBinId] = useState<string | null>(null);
  const [toBinId, setToBinId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [unitId, setUnitId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lots, setLots] = useState<LotLine[]>([]);
  const { siteId, sites } = useFormSite(workspaceId, site);
  const item = useChosenItem(workspaceId, itemId);
  const ownQuantity = useOwnQuantity(workspaceId, item?.unit, quantity, unitId);
  const tracked = item?.tracking === "batch" || item?.tracking === "serial";
  const key = useSubmissionKey(
    JSON.stringify([
      itemId,
      siteId,
      fromBinId,
      toBinId,
      quantity,
      unitId,
      lots,
      open,
    ]),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setItemId(defaults?.itemId ?? null);
    setSite(defaults?.siteId ?? null);
    setFromBinId(defaults?.binId ?? null);
    setToBinId(null);
    setQuantity("");
    setUnitId(null);
    setNote("");
    setLots([]);
    setError(null);
  }, [open]);

  const ready = Boolean(
    itemId &&
      siteId &&
      isQuantity(quantity) &&
      (!tracked || lotsComplete(ownQuantity, lots, "out")),
  );
  const send = async (codes: string[]) => {
    const moved = await move.mutateAsync({
      itemId: itemId ?? "",
      siteId: siteId ?? "",
      fromBinId,
      toBinId,
      quantity,
      unitId,
      ...(tracked ? { lots: lotInputs(lots) } : {}),
      comment: note.trim() || null,
      idempotencyKey: key(),
      acknowledgedWarnings: codes,
    });
    toast.success(t("inventory:documents.move.done", { number: moved.number }));
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || posting.pending) return;
    setError(null);
    if (fromBinId === toBinId) {
      setError(t("inventory:documents.move.samePlace"));
      return;
    }
    await posting.run(send, {
      onDone: () => onOpenChange(false),
      onError: setError,
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>{t("inventory:documents.move.title")}</DialogTitle>
              <DialogDescription>
                {t("inventory:documents.move.description")}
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
                  siteId={siteId ?? undefined}
                  value={itemId}
                  onChange={(next) => {
                    setItemId(next);
                    setUnitId(null);
                    setLots([]);
                  }}
                />
              </FormField>
              {sites.length !== 1 && (
                <FormField
                  id={`${base}-site`}
                  label={t("inventory:documents.form.site")}
                >
                  <SitePicker
                    id={`${base}-site`}
                    workspaceId={workspaceId}
                    value={siteId}
                    onChange={(next) => {
                      setSite(next);
                      setFromBinId(null);
                      setToBinId(null);
                    }}
                  />
                </FormField>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id={`${base}-from`}
                  label={t("inventory:documents.line.from")}
                >
                  <BinPicker
                    id={`${base}-from`}
                    workspaceId={workspaceId}
                    siteId={siteId}
                    itemId={itemId}
                    unitCode={item?.unit.code}
                    value={fromBinId}
                    noneLabel={t("inventory:documents.line.noBin")}
                    onChange={(next) => {
                      setFromBinId(next);
                      setLots([]);
                    }}
                  />
                </FormField>
                <FormField
                  id={`${base}-to`}
                  label={t("inventory:documents.line.to")}
                >
                  <BinPicker
                    id={`${base}-to`}
                    workspaceId={workspaceId}
                    siteId={siteId}
                    value={toBinId}
                    noneLabel={t("inventory:documents.line.noBin")}
                    onChange={setToBinId}
                  />
                </FormField>
              </div>
              <FormField
                id={`${base}-quantity`}
                label={t("inventory:documents.line.quantity")}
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
              {tracked && itemId && siteId && isQuantity(ownQuantity) && (
                <LotLinesField
                  workspaceId={workspaceId}
                  itemId={itemId}
                  siteId={siteId}
                  binId={fromBinId ?? "none"}
                  direction="out"
                  quantity={ownQuantity}
                  value={lots}
                  onChange={setLots}
                  moving
                />
              )}
              <FormField
                id={`${base}-note`}
                label={t("inventory:documents.line.noteOptional")}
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
              <Button type="submit" disabled={!ready} loading={move.isPending}>
                {t("inventory:documents.move.submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {posting.dialog}
    </>
  );
}

type Mode = "add" | "remove" | "set";

export function AdjustStockDialog({
  workspaceId,
  open,
  onOpenChange,
  defaults,
}: DialogProps) {
  const { t } = useTranslation();
  const base = useId();
  const adjust = useAdjustStock(workspaceId);
  const posting = useStockPosting(workspaceId);
  const settings = useInventorySettings(open ? workspaceId : "");
  const hasReasons = useHasReasons(open ? workspaceId : "");
  const [itemId, setItemId] = useState<string | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [binId, setBinId] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("add");
  const [lotId, setLotId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [unitId, setUnitId] = useState<string | null>(null);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lots, setLots] = useState<LotLine[]>([]);
  const { siteId, sites } = useFormSite(workspaceId, site);
  const item = useChosenItem(workspaceId, itemId);
  const ownQuantity = useOwnQuantity(workspaceId, item?.unit, quantity, unitId);
  const tracked = item?.tracking === "batch" || item?.tracking === "serial";
  const key = useSubmissionKey(
    JSON.stringify([
      itemId,
      siteId,
      binId,
      mode,
      quantity,
      unitId,
      reasonId,
      lots,
      lotId,
      open,
    ]),
  );
  const pickItem = () => {
    setLots([]);
    setLotId(null);
  };
  const approval = settings.data?.adjustmentsNeedApproval ?? false;

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setItemId(defaults?.itemId ?? null);
    setSite(defaults?.siteId ?? null);
    setBinId(defaults?.binId ?? null);
    setMode(defaults?.lotId ? "remove" : "add");
    setLotId(defaults?.lotId ?? null);
    setQuantity(defaults?.quantity ?? "");
    setUnitId(null);
    setReasonId(null);
    setNote("");
    setLots([]);
    setError(null);
  }, [open]);

  // "Set to" is about one batch or number that is there already.
  const setting = mode === "set";
  const oneLot = setting || (mode === "remove" && lotId !== null);
  const lotsReady =
    !tracked ||
    (oneLot
      ? Boolean(lotId)
      : lotsComplete(ownQuantity, lots, mode === "add" ? "in" : "out"));
  const why = hasReasons ? Boolean(reasonId) : Boolean(note.trim());
  const ready = Boolean(
    itemId && siteId && isQuantity(quantity, setting) && lotsReady && why,
  );
  const send = async (codes: string[]) => {
    const result = await adjust.mutateAsync({
      itemId: itemId ?? "",
      siteId: siteId ?? "",
      binId,
      mode,
      quantity,
      unitId: setting ? null : unitId,
      ...(tracked
        ? {
            lots: oneLot
              ? [{ lotId, quantity: setting ? quantity : ownQuantity }]
              : lotInputs(lots),
          }
        : {}),
      reasonId,
      note: note.trim() || null,
      idempotencyKey: key(),
      acknowledgedWarnings: codes,
    });
    toast.success(
      result.status === "in_approval"
        ? t("inventory:documents.adjust.sent", { number: result.number })
        : t("inventory:documents.adjust.done", { number: result.number }),
    );
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || posting.pending) return;
    setError(null);
    await posting.run(send, {
      onDone: () => onOpenChange(false),
      onError: setError,
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>{t("inventory:documents.adjust.title")}</DialogTitle>
              <DialogDescription>
                {approval
                  ? t("inventory:documents.adjust.approvalDescription")
                  : t("inventory:documents.adjust.description")}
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
                  siteId={siteId ?? undefined}
                  value={itemId}
                  onChange={(next) => {
                    setItemId(next);
                    setUnitId(null);
                    pickItem();
                  }}
                />
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                {sites.length !== 1 && (
                  <FormField
                    id={`${base}-site`}
                    label={t("inventory:documents.form.site")}
                  >
                    <SitePicker
                      id={`${base}-site`}
                      workspaceId={workspaceId}
                      value={siteId}
                      onChange={(next) => {
                        setSite(next);
                        setBinId(null);
                      }}
                    />
                  </FormField>
                )}
                <FormField
                  id={`${base}-bin`}
                  label={t("inventory:documents.line.bin")}
                  className={sites.length === 1 ? "sm:col-span-2" : undefined}
                >
                  <BinPicker
                    id={`${base}-bin`}
                    workspaceId={workspaceId}
                    siteId={siteId}
                    itemId={itemId}
                    unitCode={item?.unit.code}
                    value={binId}
                    noneLabel={t("inventory:documents.line.noBin")}
                    onChange={(next) => {
                      setBinId(next);
                      pickItem();
                    }}
                  />
                </FormField>
                <FormField
                  id={`${base}-mode`}
                  label={t("inventory:documents.adjust.mode")}
                >
                  <OptionSelect
                    id={`${base}-mode`}
                    value={mode}
                    options={[
                      {
                        value: "add",
                        label: t("inventory:documents.adjust.add"),
                      },
                      {
                        value: "remove",
                        label: t("inventory:documents.adjust.remove"),
                      },
                      {
                        value: "set",
                        label: t("inventory:documents.adjust.set"),
                      },
                    ]}
                    onChange={(next) => {
                      setMode((next as Mode | null) ?? "add");
                      setUnitId(null);
                      setReasonId(null);
                      pickItem();
                    }}
                  />
                </FormField>
                <FormField
                  id={`${base}-quantity`}
                  label={
                    mode === "set"
                      ? t("inventory:documents.adjust.counted")
                      : t("inventory:documents.line.quantity")
                  }
                >
                  {/* "Set to" is what was counted, in the item's own unit. */}
                  <QuantityWithUnit
                    key={mode === "set" ? "own" : "any"}
                    workspaceId={mode === "set" ? "" : workspaceId}
                    id={`${base}-quantity`}
                    itemUnit={item?.unit ?? null}
                    quantity={quantity}
                    unitId={unitId}
                    onQuantityChange={setQuantity}
                    onUnitChange={setUnitId}
                  />
                </FormField>
              </div>
              {tracked && itemId && siteId && oneLot && (
                <FormField
                  id={`${base}-lot`}
                  label={
                    item?.tracking === "serial"
                      ? t("inventory:documents.adjust.whichSerial")
                      : t("inventory:documents.adjust.whichBatch")
                  }
                >
                  <LotPicker
                    id={`${base}-lot`}
                    workspaceId={workspaceId}
                    itemId={itemId}
                    siteId={siteId}
                    serial={item?.tracking === "serial"}
                    value={lotId}
                    onChange={setLotId}
                  />
                </FormField>
              )}
              {tracked &&
                itemId &&
                siteId &&
                !oneLot &&
                isQuantity(ownQuantity) && (
                  <LotLinesField
                    key={mode}
                    workspaceId={workspaceId}
                    itemId={itemId}
                    siteId={siteId}
                    binId={binId ?? "none"}
                    direction={mode === "add" ? "in" : "out"}
                    quantity={ownQuantity}
                    value={lots}
                    onChange={setLots}
                    moving
                  />
                )}
              {hasReasons && (
                <FormField
                  id={`${base}-reason`}
                  label={t("inventory:documents.line.reason")}
                >
                  <ReasonSelect
                    workspaceId={workspaceId}
                    id={`${base}-reason`}
                    value={reasonId}
                    onChange={setReasonId}
                    scrap={mode !== "add"}
                  />
                </FormField>
              )}
              <FormField
                id={`${base}-note`}
                label={
                  hasReasons
                    ? t("inventory:documents.line.noteOptional")
                    : t("inventory:documents.line.why")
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
              <Button
                type="submit"
                disabled={!ready}
                loading={adjust.isPending}
              >
                {approval
                  ? t("inventory:documents.actions.submit")
                  : t("inventory:documents.adjust.submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {posting.dialog}
    </>
  );
}
