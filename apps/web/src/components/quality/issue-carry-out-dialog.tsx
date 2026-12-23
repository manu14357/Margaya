import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { submissionKey } from "@/components/inventory/count-errors";
import {
  FormField,
  ReasonSelect,
  useChosenItem,
  useFormSite,
  useHasReasons,
} from "@/components/inventory/document-fields";
import { BinPicker, SitePicker } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { useStockPosting } from "@/components/inventory/use-stock-posting";
import {
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "@/components/lots/lot-fields";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { IssueLine } from "@/fetchers/quality/quality";
import { useCarryOutLine } from "@/hooks/mutations/quality/use-quality-mutations";
import { toast } from "@/lib/toast";

// Carrying out a scrap or return-to-customer decision: the material leaves
// stock through an adjustment or a shipment that is linked to the NCR line,
// with the line's item, lot and quantity filled in.

export function CarryOutDialog({
  workspaceId,
  issueId,
  line,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  issueId: string;
  line: IssueLine;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const scrap = line.disposition === "scrap";
  const carry = useCarryOutLine(workspaceId, issueId);
  const posting = useStockPosting(workspaceId);
  const hasReasons = useHasReasons(open && scrap ? workspaceId : "");
  const item = useChosenItem(workspaceId, open ? line.itemId : null);
  const [site, setSite] = useState<string | null>(null);
  const [binId, setBinId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [lots, setLots] = useState<LotLine[]>([]);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [partner, setPartner] = useState("");
  const [tracking, setTracking] = useState("");
  const [error, setError] = useState<string | null>(null);
  const key = useRef("");
  const { siteId, sites } = useFormSite(workspaceId, site);
  const tracked = item?.tracking === "batch" || item?.tracking === "serial";
  const pickLots = tracked && !line.lotId;

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setSite(null);
    setBinId(null);
    setQuantity(line.quantity !== null ? String(line.quantity) : "");
    setLots([]);
    setReasonId(null);
    setNote("");
    setPartner("");
    setTracking("");
    setError(null);
    key.current = submissionKey();
  }, [open]);

  const ready = Boolean(
    siteId &&
      isQuantity(quantity) &&
      Number(quantity) > 0 &&
      (!pickLots || lotsComplete(quantity, lots, "out")) &&
      (!scrap || !hasReasons || reasonId),
  );
  const send = async (codes: string[]) => {
    await carry.mutateAsync({
      lineId: line.id,
      body: {
        siteId: siteId ?? "",
        binId,
        quantity: quantity.trim(),
        ...(pickLots ? { lots: lotInputs(lots) } : {}),
        reasonId: scrap ? reasonId : null,
        note: note.trim() || null,
        ...(scrap
          ? {}
          : {
              partnerName: partner.trim() || null,
              trackingNumber: tracking.trim() || null,
            }),
        acknowledgedWarnings: codes,
        idempotencyKey: key.current,
      },
    });
    toast.success(
      scrap
        ? t("quality:lines.carryOut.scrapDone")
        : t("quality:lines.carryOut.returnDone"),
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
              <DialogTitle>
                {scrap
                  ? t("quality:lines.carryOut.scrapTitle")
                  : t("quality:lines.carryOut.returnTitle")}
              </DialogTitle>
              <DialogDescription>
                {scrap
                  ? t("quality:lines.carryOut.scrapDescription", {
                      line: line.description,
                    })
                  : t("quality:lines.carryOut.returnDescription", {
                      line: line.description,
                    })}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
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
                  label={t("quality:lines.carryOut.from")}
                  className={sites.length === 1 ? "sm:col-span-2" : undefined}
                >
                  <BinPicker
                    id={`${base}-bin`}
                    workspaceId={workspaceId}
                    siteId={siteId}
                    itemId={line.itemId}
                    unitCode={item?.unit.code}
                    value={binId}
                    noneLabel={t("inventory:documents.line.noBin")}
                    onChange={(next) => {
                      setBinId(next);
                      setLots([]);
                    }}
                  />
                </FormField>
                <FormField
                  id={`${base}-quantity`}
                  label={t("quality:lines.carryOut.quantity")}
                  hint={item?.unit.code}
                >
                  <Input
                    id={`${base}-quantity`}
                    inputMode="decimal"
                    value={quantity}
                    onChange={(event) => {
                      setQuantity(event.target.value);
                      setLots([]);
                    }}
                  />
                </FormField>
                {line.lotOrSerial && (
                  <FormField
                    id={`${base}-lot`}
                    label={t("quality:lines.carryOut.lot")}
                  >
                    <Input
                      id={`${base}-lot`}
                      value={line.lotOrSerial}
                      readOnly
                    />
                  </FormField>
                )}
              </div>
              {pickLots &&
                line.itemId &&
                siteId &&
                isQuantity(quantity) &&
                Number(quantity) > 0 && (
                  <LotLinesField
                    workspaceId={workspaceId}
                    itemId={line.itemId}
                    siteId={siteId}
                    binId={binId ?? "none"}
                    direction="out"
                    quantity={quantity}
                    value={lots}
                    onChange={setLots}
                    moving
                  />
                )}
              {scrap && hasReasons && (
                <FormField
                  id={`${base}-reason`}
                  label={t("inventory:documents.line.reason")}
                >
                  <ReasonSelect
                    workspaceId={workspaceId}
                    id={`${base}-reason`}
                    value={reasonId}
                    onChange={setReasonId}
                  />
                </FormField>
              )}
              {!scrap && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    id={`${base}-partner`}
                    label={t("quality:lines.carryOut.customer")}
                  >
                    <Input
                      id={`${base}-partner`}
                      value={partner}
                      maxLength={200}
                      onChange={(event) => setPartner(event.target.value)}
                    />
                  </FormField>
                  <FormField
                    id={`${base}-tracking`}
                    label={t("quality:lines.carryOut.tracking")}
                  >
                    <Input
                      id={`${base}-tracking`}
                      value={tracking}
                      maxLength={200}
                      onChange={(event) => setTracking(event.target.value)}
                    />
                  </FormField>
                </div>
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
                {t("common:actions.cancel")}
              </Button>
              <Button type="submit" disabled={!ready} loading={carry.isPending}>
                {scrap
                  ? t("quality:lines.carryOut.scrapSubmit")
                  : t("quality:lines.carryOut.returnSubmit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {posting.dialog}
    </>
  );
}
