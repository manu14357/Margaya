import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useInlineSignature } from "@/components/signatures/signature-fields";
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
import { Label } from "@/components/ui/label";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import type { CalibrationInput } from "@/fetchers/quality/quality";
import { useRecordCalibration } from "@/hooks/mutations/quality/use-quality-mutations";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { useQualityLabels } from "./quality-labels";
import { errorText } from "./quality-states";

const MAX_READINGS = 50;

type Reading = {
  // A client-only key for the row.
  key: string;
  label: string;
  nominal: string;
  found: string;
  left: string;
  unit: string;
};

let nextReadingKey = 0;

const emptyReading = (): Reading => ({
  key: `reading-${++nextReadingKey}`,
  label: "",
  nominal: "",
  found: "",
  left: "",
  unit: "",
});

/** "YYYY-MM-DDTHH:mm" in local time, for a datetime-local input. */
function localNow(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

function numberOrNull(value: string): number | null | "invalid" {
  if (value.trim() === "") return null;
  const parsed = Number(typedDecimal(value));
  return Number.isFinite(parsed) ? parsed : "invalid";
}

/**
 * Records one calibration. Records are kept as written: a wrong one is
 * corrected by recording another, never by editing.
 */
export function CalibrationDialog({
  workspaceId,
  registerItemId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  registerItemId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const ids = {
    at: useId(),
    standard: useId(),
    lab: useId(),
    temperature: useId(),
    humidity: useId(),
    note: useId(),
  };
  const record = useRecordCalibration(workspaceId, registerItemId);
  const signing = useInlineSignature(workspaceId, "calibration_record", [
    "approved",
    "reviewed",
  ]);
  const [at, setAt] = useState(localNow);
  const [result, setResult] = useState<"pass" | "fail">("pass");
  const [standard, setStandard] = useState("");
  const [lab, setLab] = useState("");
  const [temperature, setTemperature] = useState("");
  const [humidity, setHumidity] = useState("");
  const [note, setNote] = useState("");
  const [readings, setReadings] = useState<Reading[]>([]);
  const [error, setError] = useState<string | null>(null);

  const setReading = (index: number, patch: Partial<Reading>) =>
    setReadings((current) =>
      current.map((row, position) =>
        position === index ? { ...row, ...patch } : row,
      ),
    );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const when = new Date(at);
    if (Number.isNaN(when.getTime())) {
      setError(t("quality:calibration.dateInvalid"));
      return;
    }
    const temp = numberOrNull(temperature);
    const hum = numberOrNull(humidity);
    if (temp === "invalid" || hum === "invalid") {
      setError(t("quality:calibration.numberInvalid"));
      return;
    }
    const asFound: NonNullable<CalibrationInput["asFound"]> = [];
    const asLeft: NonNullable<CalibrationInput["asLeft"]> = [];
    for (const row of readings) {
      if (!row.label.trim()) continue;
      const nominal = numberOrNull(row.nominal);
      const found = numberOrNull(row.found);
      const left = numberOrNull(row.left);
      if (nominal === "invalid" || found === "invalid" || left === "invalid") {
        setError(t("quality:calibration.numberInvalid"));
        return;
      }
      const base = {
        label: row.label.trim(),
        nominal,
        unit: row.unit.trim() || null,
      };
      if (found !== null) asFound.push({ ...base, reading: found });
      if (left !== null) asLeft.push({ ...base, reading: left });
    }
    try {
      await record.mutateAsync({
        calibratedAt: when.toISOString(),
        result,
        asFound,
        asLeft,
        standardUsed: standard.trim() || null,
        performedByText: lab.trim() || null,
        temperature: temp,
        humidity: hum,
        note: note.trim() || null,
        signature: signing.signature,
      });
      toast.success(t("quality:toast.calibrationRecorded"));
      setReadings([]);
      setNote("");
      signing.reset();
      onOpenChange(false);
    } catch (caught) {
      if (!signing.showError(caught)) {
        setError(errorText(caught, t("quality:toast.saveError")));
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:calibration.title")}</DialogTitle>
            <DialogDescription>
              {t("quality:calibration.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 space-y-1.5 sm:col-span-1">
                <Label htmlFor={ids.at}>{t("quality:calibration.when")}</Label>
                <Input
                  id={ids.at}
                  type="datetime-local"
                  required
                  value={at}
                  onChange={(event) => setAt(event.target.value)}
                />
              </div>
              <fieldset className="col-span-2 space-y-1.5 sm:col-span-1">
                <legend className="mb-1.5 font-medium text-base/4.5 sm:text-sm/4">
                  {t("quality:calibration.result")}
                </legend>
                <RadioGroup
                  value={result}
                  onValueChange={(value) =>
                    setResult(value === "fail" ? "fail" : "pass")
                  }
                  className="flex-row gap-4"
                >
                  {(["pass", "fail"] as const).map((value) => (
                    // biome-ignore lint/a11y/noLabelWithoutControl: the radio is inside
                    <label
                      key={value}
                      className="flex min-h-9 items-center gap-2 text-base sm:min-h-8 sm:text-sm"
                    >
                      <Radio value={value} />
                      {labels.calibrationResult[value]}
                    </label>
                  ))}
                </RadioGroup>
              </fieldset>
              <div className="col-span-2 space-y-1.5 sm:col-span-1">
                <Label htmlFor={ids.standard}>
                  {t("quality:calibration.standard")}
                </Label>
                <Input
                  id={ids.standard}
                  maxLength={200}
                  value={standard}
                  onChange={(event) => setStandard(event.target.value)}
                />
              </div>
              <div className="col-span-2 space-y-1.5 sm:col-span-1">
                <Label htmlFor={ids.lab}>{t("quality:calibration.lab")}</Label>
                <Input
                  id={ids.lab}
                  maxLength={200}
                  value={lab}
                  placeholder={t("quality:calibration.labPlaceholder")}
                  onChange={(event) => setLab(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.temperature}>
                  {t("quality:calibration.temperature")}
                </Label>
                <Input
                  id={ids.temperature}
                  inputMode="decimal"
                  value={temperature}
                  onChange={(event) => setTemperature(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.humidity}>
                  {t("quality:calibration.humidity")}
                </Label>
                <Input
                  id={ids.humidity}
                  inputMode="decimal"
                  value={humidity}
                  onChange={(event) => setHumidity(event.target.value)}
                />
              </div>
            </div>
            <fieldset className="space-y-2">
              <legend className="font-medium text-base/4.5 sm:text-sm/4">
                {t("quality:calibration.readings")}
              </legend>
              {readings.map((row, index) => (
                <ReadingFields
                  key={row.key}
                  row={row}
                  number={index + 1}
                  onChange={(patch) => setReading(index, patch)}
                  onRemove={() =>
                    setReadings((current) =>
                      current.filter((_, position) => position !== index),
                    )
                  }
                />
              ))}
              {readings.length < MAX_READINGS && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setReadings((current) => [...current, emptyReading()])
                  }
                >
                  <Plus aria-hidden />
                  {t("quality:calibration.addReading")}
                </Button>
              )}
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor={ids.note}>{t("quality:calibration.note")}</Label>
              <Textarea
                id={ids.note}
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {signing.fields}
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={record.isPending}
              disabled={!signing.ready}
            >
              {t("quality:calibration.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One reading: each value with its own visible label. */
function ReadingFields({
  row,
  number,
  onChange,
  onRemove,
}: {
  row: Reading;
  number: number;
  onChange: (patch: Partial<Reading>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const field = (
    key: "label" | "nominal" | "found" | "left" | "unit",
    label: string,
    options: { numeric?: boolean; maxLength?: number; className?: string },
  ) => (
    <div className={cn("min-w-0 space-y-1", options.className)}>
      <Label htmlFor={`${id}-${key}`} className="text-muted-foreground text-xs">
        {label}
      </Label>
      <Input
        id={`${id}-${key}`}
        size="sm"
        inputMode={options.numeric ? "decimal" : undefined}
        maxLength={options.maxLength}
        value={row[key]}
        onChange={(event) => onChange({ [key]: event.target.value })}
      />
    </div>
  );
  return (
    <fieldset className="relative rounded-md border border-border bg-card p-2.5">
      <legend className="float-left mb-2 flex h-6 items-center font-medium text-muted-foreground text-xs">
        {t("quality:calibration.readingNumber", { number })}
      </legend>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="absolute end-1.5 top-2 text-muted-foreground hover:text-foreground"
        aria-label={t("quality:calibration.removeReadingNumber", { number })}
        title={t("quality:calibration.removeReadingNumber", { number })}
        onClick={onRemove}
      >
        <X aria-hidden />
      </Button>
      <div className="clear-both grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_minmax(0,0.8fr)]">
        {field("label", t("quality:calibration.point"), {
          maxLength: 200,
          className: "col-span-2 sm:col-span-1",
        })}
        {field("nominal", t("quality:calibration.nominal"), { numeric: true })}
        {field("found", t("quality:calibration.asFound"), { numeric: true })}
        {field("left", t("quality:calibration.asLeft"), { numeric: true })}
        {field("unit", t("quality:calibration.unit"), { maxLength: 20 })}
      </div>
    </fieldset>
  );
}
