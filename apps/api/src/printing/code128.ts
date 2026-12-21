// Code 128 for labels: the bar patterns PDFs draw, and the field data that
// makes a ZPL printer draw the same symbols. Digits-only text of even length
// uses code set C (two digits per symbol, so an SSCC stays short);
// everything else code set B, with characters outside printable ASCII
// replaced by "?".

// Bar and space widths, in modules, of symbols 0 to 106 (106 is the stop).
// biome-ignore format: the standard table, seven to a line
const PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213",
  "122312", "132212", "221213", "221312", "231212", "112232", "122132",
  "122231", "113222", "123122", "123221", "223211", "221132", "221231",
  "213212", "223112", "312131", "311222", "321122", "321221", "312212",
  "322112", "322211", "212123", "212321", "232121", "111323", "131123",
  "131321", "112313", "132113", "132311", "211313", "231113", "231311",
  "112133", "112331", "132131", "113123", "113321", "133121", "313121",
  "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111",
  "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114",
  "413111", "241112", "134111", "111242", "121142", "121241", "114212",
  "124112", "124211", "411212", "421112", "421211", "212141", "214121",
  "412121", "111143", "111341", "131141", "114113", "114311", "411113",
  "411311", "113141", "114131", "311141", "411131", "211412", "211214",
  "211232", "2331112",
] as const;

const START_B = 104;
const START_C = 105;
const STOP = 106;

export const CODE128_PATTERNS: readonly string[] = PATTERNS;

/** What the code can hold of `text`, one character per character. */
const encodable = (text: string) =>
  [...text].map((char) => (/^[ -~]$/.test(char) ? char : "?")).join("");

const usesSetC = (text: string) =>
  /^\d+$/.test(text) && text.length >= 4 && text.length % 2 === 0;

/**
 * Field data for ^BC in normal mode, before ^FH escaping. The printer packs
 * nothing by itself there, so the code set is named (">;" set C, ">:" set
 * B): the code it prints is as wide as code128Width says. A ">" in the text
 * would start such a command and is written ">0".
 */
export function code128FieldData(text: string): string {
  return usesSetC(text)
    ? `>;${text}`
    : `>:${encodable(text).replace(/>/g, ">0")}`;
}

/** The symbol values of `text`, start and checksum included, stop excluded. */
export function code128Symbols(text: string): number[] {
  const useC = usesSetC(text);
  const values: number[] = [];
  if (useC) {
    for (let index = 0; index < text.length; index += 2) {
      values.push(Number(text.slice(index, index + 2)));
    }
  } else {
    for (const char of encodable(text)) values.push(char.charCodeAt(0) - 32);
  }
  const start = useC ? START_C : START_B;
  const checksum =
    values.reduce((sum, value, index) => sum + value * (index + 1), start) %
    103;
  return [start, ...values, checksum];
}

/**
 * The bars of `text` as runs: alternating bar and space widths in modules,
 * starting with a bar, stop pattern included. No quiet zone.
 */
export function code128Runs(text: string): number[] {
  const runs: number[] = [];
  for (const symbol of [...code128Symbols(text), STOP]) {
    for (const width of PATTERNS[symbol] ?? "") runs.push(Number(width));
  }
  return runs;
}

/** How many modules wide the code for `text` is. */
export function code128Width(text: string): number {
  return code128Runs(text).reduce((sum, width) => sum + width, 0);
}
