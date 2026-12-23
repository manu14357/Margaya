// DataMatrix (ECC 200) for labels: square symbols from 10×10 to 48×48
// modules, ASCII encodation (two digits per codeword), and GS1 mode, which
// starts with FNC1 and separates variable-length fields with FNC1 too. The
// PDF draws the matrix and ZPL prints the same matrix as a graphic, so both
// show the identical symbol.

const FNC1 = 232;
const PAD = 129;

type SymbolSize = {
  size: number;
  /** Data region edge, in modules. */
  region: number;
  /** Data regions per side. */
  regions: number;
  data: number;
  ecc: number;
};

// Square ECC 200 symbols with one Reed-Solomon block.
// biome-ignore format: the standard table, one size a line
const SIZES: readonly SymbolSize[] = [
  { size: 10, region: 8, regions: 1, data: 3, ecc: 5 },
  { size: 12, region: 10, regions: 1, data: 5, ecc: 7 },
  { size: 14, region: 12, regions: 1, data: 8, ecc: 10 },
  { size: 16, region: 14, regions: 1, data: 12, ecc: 12 },
  { size: 18, region: 16, regions: 1, data: 18, ecc: 14 },
  { size: 20, region: 18, regions: 1, data: 22, ecc: 18 },
  { size: 22, region: 20, regions: 1, data: 30, ecc: 20 },
  { size: 24, region: 22, regions: 1, data: 36, ecc: 24 },
  { size: 26, region: 24, regions: 1, data: 44, ecc: 28 },
  { size: 32, region: 14, regions: 2, data: 62, ecc: 36 },
  { size: 36, region: 16, regions: 2, data: 86, ecc: 42 },
  { size: 40, region: 18, regions: 2, data: 114, ecc: 48 },
  { size: 44, region: 20, regions: 2, data: 144, ecc: 56 },
  { size: 48, region: 22, regions: 2, data: 174, ecc: 68 },
];

export const MAX_DATAMATRIX_CODEWORDS = 174;

/**
 * The data codewords of `text` in ASCII encodation. In GS1 mode the text is
 * an element string: FNC1 comes first, and each group separator (ASCII 29)
 * is written as FNC1.
 */
export function dataMatrixCodewords(text: string, gs1 = false): number[] {
  const words: number[] = gs1 ? [FNC1] : [];
  const bytes = [...Buffer.from(text, "utf8")];
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index] ?? 0;
    const next = bytes[index + 1];
    const isDigit = (value: number | undefined) =>
      value !== undefined && value >= 48 && value <= 57;
    if (isDigit(byte) && isDigit(next)) {
      words.push(130 + (byte - 48) * 10 + ((next ?? 48) - 48));
      index += 1;
    } else if (gs1 && byte === 29) {
      words.push(FNC1);
    } else if (byte < 128) {
      words.push(byte + 1);
    } else {
      // Upper shift, then the byte less 128.
      words.push(235, byte - 127);
    }
  }
  return words;
}

// GF(256) with the ECC 200 polynomial x^8 + x^5 + x^3 + x^2 + 1 (301).
const EXP = new Array<number>(512);
const LOG = new Array<number>(256);
{
  let value = 1;
  for (let power = 0; power < 255; power += 1) {
    EXP[power] = value;
    LOG[value] = power;
    value <<= 1;
    if (value & 0x100) value ^= 301;
  }
  for (let power = 255; power < 512; power += 1) {
    EXP[power] = EXP[power - 255] ?? 0;
  }
}

const multiply = (a: number, b: number) =>
  a === 0 || b === 0 ? 0 : (EXP[(LOG[a] ?? 0) + (LOG[b] ?? 0)] ?? 0);

/** The Reed-Solomon check codewords of `data`, `count` of them. */
export function reedSolomon(data: readonly number[], count: number): number[] {
  // The generator (x - a^1)(x - a^2)...(x - a^count), highest power first.
  let generator = [1];
  for (let root = 1; root <= count; root += 1) {
    const next = new Array<number>(generator.length + 1).fill(0);
    generator.forEach((coefficient, index) => {
      next[index] = (next[index] ?? 0) ^ coefficient;
      next[index + 1] =
        (next[index + 1] ?? 0) ^ multiply(coefficient, EXP[root] ?? 0);
    });
    generator = next;
  }
  const remainder = new Array<number>(count).fill(0);
  for (const word of data) {
    const factor = word ^ (remainder[0] ?? 0);
    remainder.shift();
    remainder.push(0);
    for (let index = 0; index < count; index += 1) {
      remainder[index] =
        (remainder[index] ?? 0) ^ multiply(generator[index + 1] ?? 0, factor);
    }
  }
  return remainder;
}

/** Fills the data up to the symbol's capacity with the scrambled pad. */
function padded(words: readonly number[], capacity: number): number[] {
  const out = [...words];
  if (out.length < capacity) out.push(PAD);
  while (out.length < capacity) {
    const position = out.length + 1;
    let pad = PAD + ((149 * position) % 253) + 1;
    if (pad > 254) pad -= 254;
    out.push(pad);
  }
  return out;
}

/**
 * Where each codeword bit goes in the data area (nrow × ncol): 10 × the
 * codeword's number (from 1) + its bit (1 is the highest), 1 for a module
 * that is always dark and 0 for one that is always light.
 */
export function placementGrid(nrow: number, ncol: number): Int32Array {
  const grid = new Int32Array(nrow * ncol).fill(-1);
  const module = (rowIn: number, colIn: number, word: number, bit: number) => {
    let row = rowIn;
    let col = colIn;
    if (row < 0) {
      row += nrow;
      col += 4 - ((nrow + 4) % 8);
    }
    if (col < 0) {
      col += ncol;
      row += 4 - ((ncol + 4) % 8);
    }
    grid[row * ncol + col] = 10 * word + bit;
  };
  const utah = (row: number, col: number, word: number) => {
    module(row - 2, col - 2, word, 1);
    module(row - 2, col - 1, word, 2);
    module(row - 1, col - 2, word, 3);
    module(row - 1, col - 1, word, 4);
    module(row - 1, col, word, 5);
    module(row, col - 2, word, 6);
    module(row, col - 1, word, 7);
    module(row, col, word, 8);
  };
  const corner = (cells: readonly [number, number][], word: number) => {
    cells.forEach(([row, col], index) => {
      module(row, col, word, index + 1);
    });
  };
  let word = 1;
  let row = 4;
  let col = 0;
  do {
    if (row === nrow && col === 0) {
      corner(
        [
          [nrow - 1, 0],
          [nrow - 1, 1],
          [nrow - 1, 2],
          [0, ncol - 2],
          [0, ncol - 1],
          [1, ncol - 1],
          [2, ncol - 1],
          [3, ncol - 1],
        ],
        word++,
      );
    }
    if (row === nrow - 2 && col === 0 && ncol % 4 !== 0) {
      corner(
        [
          [nrow - 3, 0],
          [nrow - 2, 0],
          [nrow - 1, 0],
          [0, ncol - 4],
          [0, ncol - 3],
          [0, ncol - 2],
          [0, ncol - 1],
          [1, ncol - 1],
        ],
        word++,
      );
    }
    if (row === nrow - 2 && col === 0 && ncol % 8 === 4) {
      corner(
        [
          [nrow - 3, 0],
          [nrow - 2, 0],
          [nrow - 1, 0],
          [0, ncol - 2],
          [0, ncol - 1],
          [1, ncol - 1],
          [2, ncol - 1],
          [3, ncol - 1],
        ],
        word++,
      );
    }
    if (row === nrow + 4 && col === 2 && ncol % 8 === 0) {
      corner(
        [
          [nrow - 1, 0],
          [nrow - 1, ncol - 1],
          [0, ncol - 3],
          [0, ncol - 2],
          [0, ncol - 1],
          [1, ncol - 3],
          [1, ncol - 2],
          [1, ncol - 1],
        ],
        word++,
      );
    }
    // Up and to the right.
    do {
      if (row < nrow && col >= 0 && grid[row * ncol + col] === -1) {
        utah(row, col, word++);
      }
      row -= 2;
      col += 2;
    } while (row >= 0 && col < ncol);
    row += 1;
    col += 3;
    // Down and to the left.
    do {
      if (row >= 0 && col < ncol && grid[row * ncol + col] === -1) {
        utah(row, col, word++);
      }
      row += 2;
      col -= 2;
    } while (row < nrow && col >= 0);
    row += 3;
    col += 1;
  } while (row < nrow || col < ncol);
  // The fixed pattern in the corner left over in some sizes.
  if (grid[nrow * ncol - 1] === -1) {
    grid[nrow * ncol - 1] = 1;
    grid[nrow * ncol - ncol - 2] = 1;
    grid[nrow * ncol - 2] = 0;
    grid[nrow * ncol - ncol - 1] = 0;
  }
  return grid;
}

export type DataMatrix = { size: number; data: boolean[][] };

/**
 * The symbol for `text`, the smallest square one it fits in; null when it
 * is empty or longer than a 48×48 symbol holds.
 */
export function dataMatrix(text: string, gs1 = false): DataMatrix | null {
  if (!text) return null;
  const words = dataMatrixCodewords(text, gs1);
  const symbol = SIZES.find((entry) => entry.data >= words.length);
  if (!symbol) return null;
  const data = padded(words, symbol.data);
  const codewords = [...data, ...reedSolomon(data, symbol.ecc)];
  const area = symbol.region * symbol.regions;
  const grid = placementGrid(area, area);
  const dark = (cell: number) => {
    if (cell === 1) return true;
    if (cell < 10) return false;
    const word = codewords[Math.floor(cell / 10) - 1] ?? 0;
    return ((word >> (8 - (cell % 10))) & 1) === 1;
  };
  const matrix: boolean[][] = [];
  const block = symbol.region + 2;
  for (let row = 0; row < symbol.size; row += 1) {
    const line: boolean[] = [];
    for (let col = 0; col < symbol.size; col += 1) {
      const localRow = row % block;
      const localCol = col % block;
      let value: boolean;
      if (localCol === 0 || localRow === block - 1) {
        value = true;
      } else if (localRow === 0) {
        value = localCol % 2 === 0;
      } else if (localCol === block - 1) {
        value = localRow % 2 === 1;
      } else {
        const areaRow = Math.floor(row / block) * symbol.region + localRow - 1;
        const areaCol = Math.floor(col / block) * symbol.region + localCol - 1;
        value = dark(grid[areaRow * area + areaCol] ?? 0);
      }
      line.push(value);
    }
    matrix.push(line);
  }
  return { size: symbol.size, data: matrix };
}

/**
 * The matrix as a ZPL graphic field (^GFA), `scale` dots a module: the
 * printer draws exactly what the PDF shows.
 */
export function dataMatrixZpl(matrix: DataMatrix, scale: number): string {
  const width = matrix.size * scale;
  const bytesPerRow = Math.ceil(width / 8);
  const rows: string[] = [];
  for (const line of matrix.data) {
    const bits = new Uint8Array(bytesPerRow);
    line.forEach((dark, col) => {
      if (!dark) return;
      for (let dot = 0; dot < scale; dot += 1) {
        const x = col * scale + dot;
        bits[x >> 3] = (bits[x >> 3] ?? 0) | (0x80 >> (x & 7));
      }
    });
    const hex = Buffer.from(bits).toString("hex").toUpperCase();
    for (let dot = 0; dot < scale; dot += 1) rows.push(hex);
  }
  const total = bytesPerRow * width;
  return `^GFA,${total},${total},${bytesPerRow},${rows.join("")}`;
}
