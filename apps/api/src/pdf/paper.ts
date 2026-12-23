import type { PdfPaper } from "./spec";

// The paper a workspace's PDFs print on. A person picks A4 or Letter in
// Settings → General; until then the workspace's time zone stands in for its
// locale: Letter in the countries that use it (the US, Canada, Mexico, most of
// Central and South America, the Philippines), A4 everywhere else. A workspace
// still on UTC has no locale yet: null, and each document falls back to the
// language of the person it is made for.

export type PaperSize = "a4" | "letter";

export const PAPER_SIZES = ["a4", "letter"] as const;

// American zones whose countries print on A4.
const A4_IN_AMERICAS = new Set([
  "America/Araguaina",
  "America/Asuncion",
  "America/Bahia",
  "America/Belem",
  "America/Boa_Vista",
  "America/Campo_Grande",
  "America/Cayenne",
  "America/Cuiaba",
  "America/Danmarkshavn",
  "America/Eirunepe",
  "America/Fortaleza",
  "America/Godthab",
  "America/Lima",
  "America/Maceio",
  "America/Manaus",
  "America/Montevideo",
  "America/Noronha",
  "America/Nuuk",
  "America/Paramaribo",
  "America/Porto_Velho",
  "America/Recife",
  "America/Rio_Branco",
  "America/Santarem",
  "America/Sao_Paulo",
  "America/Scoresbysund",
  "America/Thule",
]);

const LETTER_ELSEWHERE = new Set(["Asia/Manila", "Pacific/Honolulu"]);

/** The paper a time zone's country prints on; null for UTC or nothing set. */
export function paperForTimeZone(timeZone: string | null | undefined) {
  const zone = timeZone?.trim();
  if (!zone || zone === "UTC" || zone.startsWith("Etc/")) return null;
  if (LETTER_ELSEWHERE.has(zone)) return "letter" as const;
  if (zone.startsWith("America/")) {
    if (zone.startsWith("America/Argentina/") || A4_IN_AMERICAS.has(zone)) {
      return "a4" as const;
    }
    return "letter" as const;
  }
  return "a4" as const;
}

/** The paper a workspace prints on: its choice, else what its zone says. */
export function workspacePaperSize(input: {
  paperSize: string | null | undefined;
  timeZone: string | null | undefined;
}): PaperSize | null {
  if (input.paperSize === "a4" || input.paperSize === "letter") {
    return input.paperSize;
  }
  return paperForTimeZone(input.timeZone);
}

export function toPdfPaper(size: PaperSize): PdfPaper;
export function toPdfPaper(size: PaperSize | null): PdfPaper | null;
export function toPdfPaper(size: PaperSize | null): PdfPaper | null {
  if (size === null) return null;
  return size === "letter" ? "LETTER" : "A4";
}
