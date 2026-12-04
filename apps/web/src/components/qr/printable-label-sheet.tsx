import { createPortal } from "react-dom";
import { type LabelSheet, labelCodeSize, sheetMargins } from "@/lib/qr/labels";
import type { QrLabel } from "@/lib/qr/targets";
import "@/styles/qr-label-print.css";
import { QrCodeImage } from "./qr-code-image";

const mm = (value: number) => `${value}mm`;

/**
 * The printed pages: a grid of labels in millimetres, each a code with its
 * title line (and a second line for a task key) under it. Mounted under
 * <body> so print CSS can hide everything else.
 */
export function PrintableLabelSheet({
  pages,
  sheet,
  codeLabel,
}: {
  pages: (QrLabel | null)[][];
  sheet: LabelSheet;
  codeLabel: (title: string) => string;
}) {
  const margins = sheetMargins(sheet);
  return createPortal(
    <div data-slot="qr-label-sheet">
      <style>{`@page { size: ${sheet.paper === "A4" ? "A4" : "letter"} portrait; margin: 0; }`}</style>
      {pages.map((cells, pageIndex) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: pages have no identity
          key={pageIndex}
          data-slot="qr-label-page"
          style={{ width: mm(sheet.pageWidth), height: mm(sheet.pageHeight) }}
        >
          {cells.map((label, index) => {
            if (!label) return null;
            const column = index % sheet.columns;
            const row = Math.floor(index / sheet.columns);
            const lines = label.subtitle ? 2 : 1;
            const code = labelCodeSize(sheet, lines);
            return (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: copies repeat a label
                key={index}
                style={{
                  position: "absolute",
                  left: mm(
                    margins.left + column * (sheet.labelWidth + sheet.gapX),
                  ),
                  top: mm(margins.top + row * (sheet.labelHeight + sheet.gapY)),
                  width: mm(sheet.labelWidth),
                  height: mm(sheet.labelHeight),
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "1mm",
                  padding: "2mm",
                  boxSizing: "border-box",
                  textAlign: "center",
                }}
              >
                <QrCodeImage
                  value={label.url}
                  label={codeLabel(label.title)}
                  style={{ width: mm(code), height: mm(code), flexShrink: 0 }}
                />
                <span
                  style={{
                    display: "block",
                    maxWidth: "100%",
                    fontSize: sheet.labelHeight >= 60 ? "11pt" : "8pt",
                    fontWeight: 600,
                    lineHeight: 1.15,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {label.title}
                </span>
                {label.subtitle && (
                  <span style={{ fontSize: "7pt", lineHeight: 1.1 }}>
                    {label.subtitle}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>,
    document.body,
  );
}
