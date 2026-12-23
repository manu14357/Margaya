import type { CellValue } from "../task-export/encoders/cell";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import type { BalloonRow } from "./types";

const COLUMNS = [
  "balloon",
  "name",
  "callout",
  "feature",
  "check",
  "quantity",
  "nominal",
  "lower_limit",
  "upper_limit",
  "unit",
  "note",
  "page",
  "status",
  "found_by",
];

/** The characteristics of a drawing, one row a balloon, in their order. */
export function characteristicsCsv(balloons: readonly BalloonRow[]): string {
  let out = CSV_BOM + csvLine(COLUMNS);
  for (const row of balloons) {
    if (row.state === "removed") continue;
    const cells: CellValue[] = [
      row.number,
      row.name ?? "",
      row.text,
      row.feature,
      row.kind,
      row.quantity,
      row.nominal,
      row.lowerLimit,
      row.upperLimit,
      row.unit ?? "",
      row.note ?? "",
      row.page,
      row.state === "proposed" ? "not_checked" : "checked",
      row.source,
    ];
    out += csvLine(cells);
  }
  return out;
}
