import type { CellValue } from "../task-export/encoders/cell";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";

/** A CSV download; `rows` starts with its header. */
export function csvFile(
  name: string,
  rows: readonly CellValue[][],
  truncated: boolean,
) {
  return new Response(CSV_BOM + rows.map((row) => csvLine(row)).join(""), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name.replace(/[^A-Za-z0-9._-]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
      "X-Margaya-Truncated": String(truncated),
    },
  });
}
