import {
  addDecimal,
  compareDecimal,
  decimalPlaces,
  divideDecimal,
  multiplyDecimal,
  QUANTITY_SCALE,
  roundDecimal,
} from "@margaya/apps";

// How much an order makes and needs. Pure, in decimal strings.

const WIDE = 12;
/** The most that storing a quantity for one piece can have added to it. */
const STORED_ERROR = "0.0000005";

/** Pieces to start: what is wanted and the allowance for loss. */
export function plannedPieces(order: {
  quantity: string;
  scrapAllowance: string;
}): string {
  return addDecimal(order.quantity, order.scrapAllowance);
}

/** The share of the pieces left after this loss: 10 gives 0.9. */
function kept(scrapPercent: string): string {
  return addDecimal("1", multiplyDecimal(scrapPercent, "-0.01", WIDE), WIDE);
}

/**
 * What so many pieces take of a material: the quantity for one piece, with
 * the expected loss on top, rounded up to what the material's unit can
 * hold. A sixth of a box for each of 6 pieces is one box, not two, although
 * a sixth is stored as 0.166667.
 */
export function materialFor(
  material: { quantityPer: string; scrapPercent: string },
  pieces: string,
  unitDecimals: number,
): string {
  const share = kept(material.scrapPercent);
  const of = (perPiece: string) =>
    divideDecimal(multiplyDecimal(perPiece, pieces, WIDE), share, WIDE);
  const needed = of(material.quantityPer);
  const least =
    decimalPlaces(material.quantityPer) === QUANTITY_SCALE
      ? addDecimal(needed, `-${of(STORED_ERROR)}`, WIDE)
      : needed;
  const scale = Math.min(Math.max(unitDecimals, 0), QUANTITY_SCALE);
  const nearest = roundDecimal(needed, scale);
  if (compareDecimal(least, nearest, WIDE) <= 0) return nearest;
  return addDecimal(
    nearest,
    scale === 0 ? "1" : `0.${"1".padStart(scale, "0")}`,
  );
}

/** Two losses one after the other as one percentage. */
export function combineScrap(a: string, b: string): string {
  const left = multiplyDecimal(kept(a), kept(b), WIDE);
  return multiplyDecimal(addDecimal("1", `-${left}`, WIDE), "100", 3);
}
