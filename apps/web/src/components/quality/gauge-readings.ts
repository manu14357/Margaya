import type { GaugeDetail } from "@/fetchers/quality/quality";

type CalibrationRecord = GaugeDetail["records"][number];
type ReadingRow = {
  label: string;
  nominal: number | null;
  found: number | null;
  left: number | null;
  unit: string | null;
};

/** As-found and as-left readings side by side, one row per point. */
export function readingRows(
  record: Pick<CalibrationRecord, "asFound" | "asLeft">,
) {
  const rows = new Map<string, ReadingRow>();
  const row = (reading: CalibrationRecord["asFound"][number]) => {
    const key = `${reading.label}\u0000${reading.unit ?? ""}`;
    const existing = rows.get(key);
    if (existing) return existing;
    const next: ReadingRow = {
      label: reading.label,
      nominal: reading.nominal,
      found: null,
      left: null,
      unit: reading.unit,
    };
    rows.set(key, next);
    return next;
  };
  for (const reading of record.asFound) row(reading).found = reading.reading;
  for (const reading of record.asLeft) {
    const target = row(reading);
    target.left = reading.reading;
    target.nominal ??= reading.nominal;
  }
  return [...rows.values()];
}
