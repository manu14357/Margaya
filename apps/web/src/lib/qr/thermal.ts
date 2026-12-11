import { qrMatrix } from "./qr-code";
import type { QrLabel } from "./targets";

// Labels as a file of printer commands, for label printers that print one
// label at a time from a roll. The printer draws the code and the text
// itself, so nothing is scaled or blurred on the way. One file holds every
// label and its copies; it is sent to the printer as it is.

const DOTS_PER_MM = { 203: 8, 300: 11.8 } as const;
export type ThermalDpi = keyof typeof DOTS_PER_MM;

export type ThermalLabelId =
  | "roll-100x50-203"
  | "roll-100x50-300"
  | "roll-50x25-203"
  | "roll-50x25-300";

export type ThermalLabel = {
  id: ThermalLabelId;
  width: number;
  height: number;
  dpi: ThermalDpi;
};

export const THERMAL_LABELS: readonly ThermalLabel[] = [
  { id: "roll-100x50-203", width: 100, height: 50, dpi: 203 },
  { id: "roll-100x50-300", width: 100, height: 50, dpi: 300 },
  { id: "roll-50x25-203", width: 50, height: 25, dpi: 203 },
  { id: "roll-50x25-300", width: 50, height: 25, dpi: 300 },
];

export function thermalLabel(id: string): ThermalLabel | null {
  return THERMAL_LABELS.find((label) => label.id === id) ?? null;
}

/**
 * Text as field data that can't end the field or start a command: control
 * characters go, and ^ ~ _ \ are sent as their code after the escape mark.
 * A backslash is doubled, since a text block reads it as its own escape.
 */
export function thermalText(value: string): string {
  return (
    value
      // biome-ignore lint/suspicious/noControlCharactersInRegex: they never print
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .trim()
      .replace(/[\^~_\\]/g, (char) =>
        char === "\\"
          ? "_5C_5C"
          : `_${char.charCodeAt(0).toString(16).toUpperCase()}`,
      )
  );
}

/** The largest magnification (1 to 10) at which the code fits `dots`. */
function magnification(text: string, dots: number): number {
  const { size } = qrMatrix(text, 0);
  return Math.min(10, Math.max(1, Math.floor(dots / size)));
}

function command(label: QrLabel, format: ThermalLabel, copies: number): string {
  const perMm = DOTS_PER_MM[format.dpi];
  const dots = (mm: number) => Math.round(mm * perMm);
  const margin = dots(format.height > 30 ? 4 : 2);
  const code = dots(format.height) - 2 * margin;
  const scale = magnification(label.url, code);
  const codeWidth = qrMatrix(label.url, 0).size * scale;
  const textX = margin + codeWidth + margin;
  const textWidth = dots(format.width) - textX - margin;
  const large = dots(format.height > 30 ? 5 : 2.6);
  const small = dots(format.height > 30 ? 3.6 : 2.2);
  const titleLines = format.height > 30 ? 4 : 3;
  return [
    "^XA",
    "^CI28",
    `^PW${dots(format.width)}`,
    `^LL${dots(format.height)}`,
    "^LH0,0",
    // Some printers push a code down by 10 dots; the margin covers it.
    `^FO${margin},${margin}^BQN,2,${scale}^FH_^FDMA,${thermalText(label.url)}^FS`,
    ...(label.subtitle
      ? [
          `^FO${textX},${margin}^A0N,${large},${large}^FB${textWidth},2,0,L^FH_^FD${thermalText(label.subtitle)}^FS`,
        ]
      : []),
    `^FO${textX},${margin + (label.subtitle ? Math.round(large * 2.3) : 0)}^A0N,${small},${small}^FB${textWidth},${titleLines},0,L^FH_^FD${thermalText(label.title)}^FS`,
    `^PQ${copies}`,
    "^XZ",
  ].join("\n");
}

/** One file for all labels, `copies` of each. */
export function thermalFile(
  labels: readonly QrLabel[],
  format: ThermalLabel,
  copies = 1,
): string {
  return `${labels.map((label) => command(label, format, copies)).join("\n")}\n`;
}
