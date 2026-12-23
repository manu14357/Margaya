import { compareDecimal } from "@margaya/apps";
import { Check, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import { QuantityPad, showWhole } from "@/components/inventory/quantity-pad";
import { ScanField } from "@/components/inventory/scan-field";
import { type Notice, NoticeBar } from "@/components/inventory/scan-floor";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  FloorOperation,
  FloorUnit,
  ReportInput,
  ReportKind,
} from "@/fetchers/production/floor";
import type { OperationActions } from "@/hooks/mutations/production/use-floor-mutations";
import { cn } from "@/lib/cn";
import { piecesLeft } from "@/lib/production-floor";
import { BIG_BUTTON, type FloorPosting } from "./floor-ui";

/** Units a report can still be about. */
const reportable = (unit: FloorUnit, kind: ReportKind) =>
  unit.status !== "scrapped" &&
  unit.lotStatus === "available" &&
  !(kind === "good" && unit.good);

/**
 * Pieces made, scrapped or to rework: how many, why, and for items with
 * serial numbers which ones. Opens in the page, with keys for gloves.
 */
export function ReportPanel({
  operation,
  kind,
  lotId,
  actions,
  posting,
  onClose,
}: {
  operation: FloorOperation;
  kind: ReportKind;
  /** The serial number in hand. */
  lotId?: string | null;
  actions: OperationActions;
  posting: FloorPosting;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const left = piecesLeft(operation);
  const units =
    operation.itemTracking === "serial"
      ? operation.units.filter((unit) => reportable(unit, kind))
      : [];
  const byUnit = operation.itemTracking === "serial" && units.length > 0;
  const [quantity, setQuantity] = useState(left === "1" ? "1" : "");
  const [chosen, setChosen] = useState<readonly string[]>(() =>
    units
      .filter((unit) => units.length === 1 || unit.lotId === lotId)
      .map((unit) => unit.lotId),
  );
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [scanned, setScanned] = useState<Notice | null>(null);
  const reasons = kind === "good" ? [] : operation.reasons[kind];
  const unit = operation.item.unit;
  const amount = byUnit ? String(chosen.length) : quantity;
  const needsReason = kind === "scrap" && !reasonId && !note.trim();
  const ready = isQuantity(amount) && !needsReason;

  const titles: Record<ReportKind, string> = {
    good: t("production:floor.report.good"),
    scrap: t("production:floor.report.scrap"),
    rework: t("production:floor.report.rework"),
  };
  const toggle = (lotId: string) =>
    setChosen((current) =>
      current.includes(lotId)
        ? current.filter((other) => other !== lotId)
        : [...current, lotId],
    );
  const onCode = (code: string) => {
    // A label holds the unit's address; its last part is the unit.
    const text = code.trim();
    const found = units.find(
      (candidate) =>
        candidate.number.toLowerCase() === text.toLowerCase() ||
        text.split(/[?#]/)[0]?.split("/").at(-1) === candidate.lotId,
    );
    if (!found) {
      setScanned({
        tone: "error",
        text: t("production:floor.report.notHere", { code }),
      });
      return;
    }
    setScanned(null);
    setChosen((current) =>
      current.includes(found.lotId) ? current : [...current, found.lotId],
    );
  };
  const submit = () => {
    if (!ready) return;
    const input: ReportInput = {
      kind,
      quantity: amount,
      ...(reasonId && { reasonId }),
      ...(byUnit && { lotIds: [...chosen] }),
      ...(note.trim() && { note: note.trim() }),
    };
    const said = `${titles[kind]} ${format(amount, unit)}`;
    void posting.run(
      "report",
      (extra) => actions.report({ ...input, ...extra }, said),
      () => {
        onClose();
        return t("production:floor.report.done", {
          what: titles[kind],
          quantity: format(amount, unit),
        });
      },
    );
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-5 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <h2
          id={`${id}-title`}
          className="min-w-0 break-words font-semibold text-lg"
        >
          {titles[kind]}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-xl"
          aria-label={t("production:floor.close")}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      {byUnit && (
        // Beside the form, not in it: it is one itself, and a scan ends with
        // Enter.
        <div className="flex flex-col gap-3">
          <ScanField
            floor
            label={t("production:floor.report.scanUnit")}
            onCode={onCode}
          />
          <NoticeBar notice={scanned} />
        </div>
      )}
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {byUnit ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-medium text-base">
              {t("production:floor.report.whichUnits")}
            </legend>
            <div className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
              {units.map((candidate) => {
                const on = chosen.includes(candidate.lotId);
                return (
                  <Button
                    key={candidate.lotId}
                    type="button"
                    variant="outline"
                    aria-pressed={on}
                    className={cn(
                      "h-14 min-w-0 justify-start text-base sm:h-14 sm:text-base",
                      on && "border-primary bg-accent ring-1 ring-primary/40",
                    )}
                    onClick={() => toggle(candidate.lotId)}
                  >
                    <Check
                      aria-hidden
                      className={cn("shrink-0", !on && "invisible")}
                    />
                    <span className="truncate">{candidate.number}</span>
                  </Button>
                );
              })}
            </div>
          </fieldset>
        ) : (
          <div className="flex flex-col gap-3">
            <QuantityPad
              id={`${id}-quantity`}
              label={t("production:floor.report.howMany")}
              value={quantity}
              onChange={setQuantity}
              decimals={operation.itemDecimals}
              unit={unit}
            />
            {kind === "good" && compareDecimal(left, "0") > 0 && (
              <Button
                type="button"
                variant="secondary"
                className={BIG_BUTTON}
                onClick={() => setQuantity(left)}
              >
                {t("production:floor.report.all", {
                  quantity: format(left, unit),
                })}
              </Button>
            )}
          </div>
        )}
        {reasons.length > 0 && (
          <fieldset>
            <legend className="mb-2 font-medium text-base">
              {t("production:floor.report.reason")}
            </legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {reasons.map((reason) => {
                const on = reason.id === reasonId;
                return (
                  <Button
                    key={reason.id}
                    type="button"
                    variant="outline"
                    aria-pressed={on}
                    className={cn(
                      "h-auto min-h-14 whitespace-normal py-2 text-base sm:h-auto sm:text-base",
                      on && "border-primary bg-accent ring-1 ring-primary/40",
                    )}
                    onClick={() => setReasonId(on ? null : reason.id)}
                  >
                    {reason.name}
                  </Button>
                );
              })}
            </div>
          </fieldset>
        )}
        {kind !== "good" && (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-note`} className="text-base sm:text-base">
              {reasons.length > 0
                ? t("production:floor.report.note")
                : t("production:floor.report.why")}
            </Label>
            <Textarea
              id={`${id}-note`}
              value={note}
              rows={2}
              maxLength={2000}
              className="text-base sm:text-base"
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        )}
        <Button
          ref={showWhole}
          type="submit"
          variant={kind === "scrap" ? "destructive" : "default"}
          className={BIG_BUTTON}
          disabled={!ready}
          loading={posting.doing === "report"}
        >
          {isQuantity(amount)
            ? t("production:floor.report.send", {
                what: titles[kind],
                quantity: format(amount, unit),
              })
            : titles[kind]}
        </Button>
      </form>
    </section>
  );
}
