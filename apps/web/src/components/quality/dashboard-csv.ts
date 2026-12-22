import { csvCell } from "@/lib/analytics/csv";

type Row = { label: string; count: number };

/**
 * The dashboard's figures as one CSV: a header, then one line per figure
 * and one per breakdown row, each naming its section. Spreadsheet-safe
 * cells, CRLF line ends and a byte-order mark, as the other CSV downloads.
 */
export function dashboardCsv(
  headers: { section: string; label: string; count: string },
  sections: readonly { title: string; rows: readonly Row[] }[],
): string {
  const lines = [
    [headers.section, headers.label, headers.count].map(csvCell).join(","),
  ];
  for (const section of sections) {
    for (const row of section.rows) {
      lines.push(
        [csvCell(section.title), csvCell(row.label), csvCell(row.count)].join(
          ",",
        ),
      );
    }
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
