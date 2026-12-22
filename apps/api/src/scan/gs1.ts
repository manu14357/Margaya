// GS1 barcodes: the application identifiers (AIs) a GS1-128, GS1
// DataMatrix or GS1 QR code carries, read into the fields a receipt or a
// scan needs: the SSCC of a handling unit (00), the GTIN of an item (01,
// and 02 for the contents of a unit), the batch (10), the dates (11, 13, 15,
// 17), the serial number (21) and counts (30, 37). Pure: no database.
//
// Three ways a code reaches us:
// - as the scanner reads it: an optional symbology prefix (]C1, ]d2, ]Q3,
//   ]e0), then AIs back to back, a variable-length field ended by the group
//   separator (ASCII 29) unless it is last;
// - as people type it: "(01)09501101530003(17)271231(10)AB-12";
// - as digits only with no separator, which is only read when it starts
//   with an SSCC or a GTIN whose check digit is right, so a plain number is
//   never taken for a GS1 code.

export const GROUP_SEPARATOR = "\u001d";

type AiDefinition = {
  /** Fixed length of the value, or the longest a variable one may be. */
  length: number;
  fixed: boolean;
  digits: boolean;
};

const AIS: Record<string, AiDefinition> = {
  "00": { length: 18, fixed: true, digits: true },
  "01": { length: 14, fixed: true, digits: true },
  "02": { length: 14, fixed: true, digits: true },
  "10": { length: 20, fixed: false, digits: false },
  "11": { length: 6, fixed: true, digits: true },
  "13": { length: 6, fixed: true, digits: true },
  "15": { length: 6, fixed: true, digits: true },
  "17": { length: 6, fixed: true, digits: true },
  "21": { length: 20, fixed: false, digits: false },
  "30": { length: 8, fixed: false, digits: true },
  "37": { length: 8, fixed: false, digits: true },
};

export type Gs1Element = { ai: string; value: string };

export type Gs1Data = {
  elements: Gs1Element[];
  /** AI 00, 18 digits. */
  sscc?: string;
  /** AI 01, 14 digits. */
  gtin?: string;
  /** AI 02: the GTIN of what a unit holds. */
  contentGtin?: string;
  /** AI 10. */
  batch?: string;
  /** AI 21. */
  serial?: string;
  /** AI 11, as YYYY-MM-DD. */
  producedOn?: string;
  /** AI 13. */
  packedOn?: string;
  /** AI 15. */
  bestBefore?: string;
  /** AI 17. */
  expiresOn?: string;
  /** AI 30 or 37, as digits. */
  count?: string;
};

const SYMBOLOGY = /^\][A-Za-z][0-9A-Za-z]/;
const GS1_SYMBOLOGIES = new Set(["]C1", "]d2", "]Q3", "]e0", "]J1"]);

/** The GS1 check digit (mod 10, weights 3 and 1 from the right) of `body`. */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  for (let index = 0; index < body.length; index += 1) {
    const digit = Number(body[body.length - 1 - index]);
    sum += digit * (index % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** Whether the digits end in their right GS1 check digit (GTIN, SSCC). */
export function hasValidCheckDigit(digits: string): boolean {
  if (!/^\d{2,}$/.test(digits)) return false;
  return gs1CheckDigit(digits.slice(0, -1)) === Number(digits.slice(-1));
}

/** GTIN-8, -12, -13 or -14 as 14 digits; null when not a GTIN. */
export function normalizeGtin(value: string): string | null {
  const digits = value.trim();
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits)) return null;
  if (!hasValidCheckDigit(digits)) return null;
  return digits.padStart(14, "0");
}

/**
 * A GS1 date (YYMMDD) as YYYY-MM-DD. The century is the one that puts the
 * year at most 49 years back or 50 ahead of `today`; day 00 means the last
 * day of the month. Null when it is no date.
 */
export function gs1Date(value: string, today = new Date()): string | null {
  const match = /^(\d{2})(\d{2})(\d{2})$/.exec(value);
  if (!match) return null;
  const [, yy, mm, dd] = match;
  const month = Number(mm);
  if (month < 1 || month > 12) return null;
  const thisYear = today.getUTCFullYear();
  const century = Math.floor(thisYear / 100) * 100;
  let year = century + Number(yy);
  const ahead = year - thisYear;
  if (ahead > 50) year -= 100;
  else if (ahead < -49) year += 100;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Number(dd) === 0 ? lastDay : Number(dd);
  if (day > lastDay) return null;
  return `${year}-${mm}-${String(day).padStart(2, "0")}`;
}

function readBracketed(code: string): Gs1Element[] | null {
  const elements: Gs1Element[] = [];
  const pattern = /\((\d{2,4})\)([^(]*)/gy;
  let match: RegExpExecArray | null = pattern.exec(code);
  let read = 0;
  while (match) {
    const [whole, ai = "", value = ""] = match;
    elements.push({ ai, value: value.replaceAll(GROUP_SEPARATOR, "") });
    read += whole.length;
    match = pattern.exec(code);
  }
  return read === code.length && elements.length > 0 ? elements : null;
}

function readRaw(code: string): Gs1Element[] | null {
  const elements: Gs1Element[] = [];
  let at = 0;
  while (at < code.length) {
    if (code[at] === GROUP_SEPARATOR) {
      at += 1;
      continue;
    }
    const ai = code.slice(at, at + 2);
    const definition = AIS[ai];
    // An AI this reader doesn't know: its length is unknown, so nothing
    // after it can be read safely.
    if (!definition) return null;
    at += 2;
    if (definition.fixed) {
      const value = code.slice(at, at + definition.length);
      if (value.length !== definition.length) return null;
      elements.push({ ai, value });
      at += definition.length;
    } else {
      const end = code.indexOf(GROUP_SEPARATOR, at);
      const stop = end === -1 ? code.length : end;
      const value = code.slice(at, stop);
      if (value.length === 0 || value.length > definition.length) return null;
      elements.push({ ai, value });
      at = stop;
    }
  }
  return elements.length > 0 ? elements : null;
}

/**
 * The GS1 fields of a scanned or typed code, or null when it is no GS1
 * code (or a broken one: a wrong check digit, a bad date, a field too long).
 */
export function parseGs1(raw: string, today = new Date()): Gs1Data | null {
  // Keep the group separator; drop what wedge scanners add around a code.
  let code = raw
    .replace(/^[\s\r\n]+|[\s\r\n]+$/g, "")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: scanners send them
    .replace(/[\u0000-\u001c\u001e-\u001f\u007f]/g, "");
  let marked = false;
  const prefix = SYMBOLOGY.exec(code)?.[0];
  if (prefix) {
    if (!GS1_SYMBOLOGIES.has(prefix)) return null;
    marked = true;
    code = code.slice(prefix.length);
  }
  if (code.startsWith(GROUP_SEPARATOR)) {
    marked = true;
    code = code.slice(1);
  }
  let elements: Gs1Element[] | null;
  if (code.startsWith("(")) {
    elements = readBracketed(code);
  } else if (/^\d/.test(code)) {
    if (!marked && !code.includes(GROUP_SEPARATOR)) {
      // Digits only: an SSCC or a GTIN first, with its check digit right.
      const lead = code.slice(0, 2);
      const length =
        lead === "00" ? 18 : lead === "01" || lead === "02" ? 14 : 0;
      if (!length || !hasValidCheckDigit(code.slice(2, 2 + length))) {
        return null;
      }
    }
    elements = readRaw(code);
  } else {
    return null;
  }
  if (!elements) return null;
  return readElements(elements, today);
}

function readElements(elements: Gs1Element[], today: Date): Gs1Data | null {
  const data: Gs1Data = { elements };
  for (const { ai, value } of elements) {
    const definition = AIS[ai];
    if (!definition) continue;
    if (definition.digits && !/^\d+$/.test(value)) return null;
    if (definition.fixed && value.length !== definition.length) return null;
    if (!definition.fixed && value.length > definition.length) return null;
    switch (ai) {
      case "00":
        if (!hasValidCheckDigit(value)) return null;
        data.sscc = value;
        break;
      case "01":
      case "02": {
        if (!hasValidCheckDigit(value)) return null;
        if (ai === "01") data.gtin = value;
        else data.contentGtin = value;
        break;
      }
      case "10":
        data.batch = value;
        break;
      case "21":
        data.serial = value;
        break;
      case "11":
      case "13":
      case "15":
      case "17": {
        const date = gs1Date(value, today);
        if (!date) return null;
        if (ai === "11") data.producedOn = date;
        else if (ai === "13") data.packedOn = date;
        else if (ai === "15") data.bestBefore = date;
        else data.expiresOn = date;
        break;
      }
      case "30":
      case "37":
        data.count = value.replace(/^0+(?=\d)/, "");
        break;
    }
  }
  const known = elements.some(({ ai }) => ai in AIS);
  return known ? data : null;
}

/**
 * A GS1 element string, for a label: fixed fields first, each variable one
 * ended by the group separator unless it is last.
 */
export function gs1ElementString(elements: readonly Gs1Element[]): string {
  const ordered = [...elements].sort(
    (a, b) => Number(!AIS[a.ai]?.fixed) - Number(!AIS[b.ai]?.fixed),
  );
  return ordered
    .map(({ ai, value }, index) => {
      const variable = !AIS[ai]?.fixed;
      const last = index === ordered.length - 1;
      return `${ai}${value}${variable && !last ? GROUP_SEPARATOR : ""}`;
    })
    .join("");
}
