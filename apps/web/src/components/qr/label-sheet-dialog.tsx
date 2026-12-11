import { Download, Printer } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DEFAULT_LABEL_SHEET,
  LABEL_SHEETS,
  type LabelSheetId,
  labelSheet,
  MAX_LABEL_COPIES,
  MAX_LABELS_PER_PRINT,
  paginateLabels,
} from "@/lib/qr/labels";
import type { QrLabel } from "@/lib/qr/targets";
import {
  THERMAL_LABELS,
  type ThermalLabelId,
  thermalFile,
  thermalLabel,
} from "@/lib/qr/thermal";
import { saveFile } from "@/lib/save-file";
import { PrintableLabelSheet } from "./printable-label-sheet";

/** The sheet's name in the picker; static keys for the i18n checks. */
function useSheetNames(): Record<LabelSheetId | ThermalLabelId, string> {
  const { t } = useTranslation();
  return {
    "a4-3x7": t("common:qr.sheet.sizes.a4-3x7"),
    "a4-2x4": t("common:qr.sheet.sizes.a4-2x4"),
    "a4-3x4-square": t("common:qr.sheet.sizes.a4-3x4-square"),
    "letter-2x5": t("common:qr.sheet.sizes.letter-2x5"),
    "letter-2x3": t("common:qr.sheet.sizes.letter-2x3"),
    "a4-1": t("common:qr.sheet.sizes.a4-1"),
    "roll-100x50-203": t("common:qr.sheet.sizes.roll-100x50-203"),
    "roll-100x50-300": t("common:qr.sheet.sizes.roll-100x50-300"),
    "roll-50x25-203": t("common:qr.sheet.sizes.roll-50x25-203"),
    "roll-50x25-300": t("common:qr.sheet.sizes.roll-50x25-300"),
  };
}

function wholeNumber(value: string, min: number, max: number) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(max, Math.max(min, parsed));
}

/**
 * Picks QR codes and a label sheet, then prints them with the browser's
 * print dialog: one code with a title line per label. A label printer's roll
 * gives a file to send to that printer instead.
 */
export function LabelSheetDialog({
  labels,
  open,
  onOpenChange,
  initialSelectedIds,
}: {
  labels: QrLabel[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Defaults to every label. */
  initialSelectedIds?: string[];
}) {
  const { t } = useTranslation();
  const ids = { sheet: useId(), copies: useId(), skip: useId() };
  const names = useSheetNames();
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(initialSelectedIds ?? labels.map((label) => label.id)),
  );
  const [sheetId, setSheetId] = useState<LabelSheetId | ThermalLabelId>(
    DEFAULT_LABEL_SHEET,
  );
  const [copies, setCopies] = useState("1");
  const [skip, setSkip] = useState("0");
  const [printing, setPrinting] = useState(false);

  // Opening starts from the caller's choice again; later renders keep the
  // person's own ticks even when the caller passes new arrays.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSelected(
        new Set(initialSelectedIds ?? labels.map((label) => label.id)),
      );
    }
  }

  const sheet = labelSheet(sheetId);
  const perSheet = sheet.columns * sheet.rows;
  const chosen = labels.filter((label) => selected.has(label.id));
  const copyCount = wholeNumber(copies, 1, MAX_LABEL_COPIES);
  const skipCount = wholeNumber(skip, 0, perSheet - 1);
  const pages = useMemo(
    () => paginateLabels(chosen, sheet, { copies: copyCount, skip: skipCount }),
    [chosen, sheet, copyCount, skipCount],
  );
  const labelTotal = Math.min(MAX_LABELS_PER_PRINT, chosen.length * copyCount);
  const roll = thermalLabel(sheetId);

  const download = () => {
    if (!roll) return;
    const fitting = chosen.slice(
      0,
      Math.floor(MAX_LABELS_PER_PRINT / copyCount),
    );
    const name = fitting.length === 1 ? fitting[0]?.subtitle : null;
    saveFile(
      new Blob([thermalFile(fitting, roll, copyCount)], {
        type: "application/octet-stream",
      }),
      `${(name || "labels").replace(/[^\p{L}\p{N}.-]+/gu, "-")}.zpl`,
    );
  };

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    // Let the sheet mount before the print dialog takes a snapshot.
    const timer = window.setTimeout(() => window.print(), 50);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", done);
    };
  }, [printing]);

  const toggle = (id: string, checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("common:qr.sheet.title")}</DialogTitle>
            <DialogDescription>
              {t("common:qr.sheet.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {labels.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t("common:qr.sheet.empty")}
              </p>
            ) : (
              <fieldset className="min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <legend className="font-medium text-sm">
                    {t("common:qr.sheet.codes")}
                  </legend>
                  <Button
                    variant="link"
                    size="xs"
                    onClick={() =>
                      setSelected(
                        selected.size === labels.length
                          ? new Set()
                          : new Set(labels.map((label) => label.id)),
                      )
                    }
                  >
                    {selected.size === labels.length
                      ? t("common:qr.sheet.selectNone")
                      : t("common:qr.sheet.selectAll")}
                  </Button>
                </div>
                <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-md border p-2">
                  {labels.map((label) => (
                    // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                    <label
                      key={label.id}
                      className="flex min-h-9 items-center gap-2 text-sm"
                    >
                      <Checkbox
                        checked={selected.has(label.id)}
                        onCheckedChange={(checked) =>
                          toggle(label.id, checked === true)
                        }
                      />
                      <span className="min-w-0 truncate">{label.title}</span>
                      {label.subtitle && (
                        <span className="shrink-0 text-muted-foreground text-xs">
                          {label.subtitle}
                        </span>
                      )}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={ids.sheet}>{t("common:qr.sheet.sheet")}</Label>
              <Select
                value={sheetId}
                onValueChange={(value) =>
                  setSheetId(
                    thermalLabel(String(value))?.id ??
                      labelSheet(String(value)).id,
                  )
                }
              >
                <SelectTrigger id={ids.sheet} className="w-full">
                  <SelectValue>{names[sheetId]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {[...LABEL_SHEETS, ...THERMAL_LABELS].map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {names[option.id]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={ids.copies}>
                  {t("common:qr.sheet.copies")}
                </Label>
                <Input
                  id={ids.copies}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_LABEL_COPIES}
                  value={copies}
                  onChange={(event) => setCopies(event.target.value)}
                />
              </div>
              {!roll && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.skip}>{t("common:qr.sheet.skip")}</Label>
                  <Input
                    id={ids.skip}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={perSheet - 1}
                    value={skip}
                    aria-describedby={`${ids.skip}-hint`}
                    onChange={(event) => setSkip(event.target.value)}
                  />
                </div>
              )}
            </div>
            <p
              id={`${ids.skip}-hint`}
              className="text-muted-foreground text-xs"
            >
              {roll
                ? t("common:qr.sheet.rollHint")
                : t("common:qr.sheet.skipHint")}
            </p>
            <p className="text-sm" aria-live="polite">
              {t("common:qr.sheet.labelCount", { count: labelTotal })}
              {!roll && (
                <>
                  {" · "}
                  {t("common:qr.sheet.sheetCount", { count: pages.length })}
                </>
              )}
            </p>
            {chosen.length * copyCount > MAX_LABELS_PER_PRINT && (
              <p className="text-muted-foreground text-xs">
                {t("common:qr.sheet.tooMany")}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("common:actions.cancel")}
            </Button>
            {roll ? (
              <Button disabled={chosen.length === 0} onClick={download}>
                <Download className="size-4" />
                {t("common:qr.sheet.downloadFile")}
              </Button>
            ) : (
              <Button
                disabled={pages.length === 0 || printing}
                onClick={() => setPrinting(true)}
              >
                <Printer className="size-4" />
                {t("common:qr.sheet.print")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {printing && (
        <PrintableLabelSheet
          pages={pages}
          sheet={sheet}
          codeLabel={(title) => t("common:qr.codeAlt", { title })}
        />
      )}
    </>
  );
}
