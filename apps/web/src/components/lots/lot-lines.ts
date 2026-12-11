import { addDecimal, compareDecimal } from "@margaya/apps";
import type { ItemLotOption } from "@/fetchers/lot/settings";
import { isQuantity } from "../inventory/quantity";

// The lots of one line, as the fields hold them, without any React.

export type LotLine = {
  /** A lot that exists. */
  lotId?: string | null;
  /** Its number; where stock comes in also a new one, or "" for the next. */
  number?: string;
  quantity: string;
  expiresOn?: string | null;
  manufacturedOn?: string | null;
  supplierLot?: string | null;
  properties?: Record<string, string | number | boolean>;
  /** Why an expired lot is used, when the policy asks. */
  overrideReason?: string;
};

export const sumLots = (lines: readonly { quantity: string }[]): string =>
  lines.reduce(
    (sum, line) =>
      isQuantity(line.quantity) ? addDecimal(sum, line.quantity) : sum,
    "0",
  );

/** quantity minus what the lines name; negative when they name too much. */
export const lotsLeft = (
  quantity: string,
  lines: readonly { quantity: string }[],
): string => {
  const named = sumLots(lines);
  return addDecimal(
    isQuantity(quantity) ? quantity : "0",
    isQuantity(named) ? `-${named}` : "0",
  );
};

/** The lines name exactly the quantity, and each names a lot. */
export function lotsComplete(
  quantity: string,
  lines: readonly LotLine[],
  direction: "in" | "out",
): boolean {
  const used = lines.filter((line) => isQuantity(line.quantity));
  return (
    used.length > 0 &&
    compareDecimal(sumLots(used), isQuantity(quantity) ? quantity : "0") ===
      0 &&
    (direction === "in" || used.every((line) => line.lotId))
  );
}

/** What the API takes; lines without a quantity are left out. */
export const lotInputs = (lines: readonly LotLine[]) =>
  lines
    .filter((line) => isQuantity(line.quantity))
    .map((line) => ({
      ...(line.lotId
        ? { lotId: line.lotId }
        : line.number?.trim()
          ? { number: line.number.trim() }
          : {}),
      quantity: line.quantity,
      ...(line.expiresOn ? { expiresOn: line.expiresOn } : {}),
      ...(line.manufacturedOn ? { manufacturedOn: line.manufacturedOn } : {}),
      ...(line.supplierLot?.trim()
        ? { supplierLot: line.supplierLot.trim() }
        : {}),
      ...(line.properties && Object.keys(line.properties).length > 0
        ? { properties: line.properties }
        : {}),
      ...(line.overrideReason?.trim()
        ? { overrideReason: line.overrideReason.trim() }
        : {}),
    }));

/**
 * Fills a quantity from lots, first expiry first (the order they come in).
 * Expired, held and rejected lots are never suggested. A lot whose quantity
 * is hidden (a blind count) is only suggested when it is the only one.
 */
export function suggestLots(
  lots: readonly ItemLotOption[],
  quantity: string,
): LotLine[] {
  if (!isQuantity(quantity)) return [];
  const good = lots.filter((lot) => lot.status === "available" && !lot.expired);
  const usable = good.filter((lot) => lot.usable);
  const choices = onePlace(usable.length > 0 ? usable : good, quantity);
  const [only, ...others] = choices;
  if (only && others.length === 0 && only.onHand === null) {
    return [lineOf(only, quantity)];
  }
  const lines: LotLine[] = [];
  let left = quantity;
  for (const lot of choices) {
    if (compareDecimal(left, "0") <= 0) break;
    if (lot.onHand === null || compareDecimal(lot.onHand, "0") <= 0) continue;
    const take = compareDecimal(lot.onHand, left) < 0 ? lot.onHand : left;
    lines.push(lineOf(lot, take));
    left = addDecimal(left, `-${take}`);
  }
  return lines;
}

/**
 * A line takes its stock from one place: the first that holds enough, else
 * the place of the lot that expires first.
 */
function onePlace(lots: readonly ItemLotOption[], quantity: string) {
  const places = new Map<string, ItemLotOption[]>();
  for (const lot of lots) {
    const key = `${lot.site?.id ?? ""}|${lot.bin?.id ?? ""}`;
    places.set(key, [...(places.get(key) ?? []), lot]);
  }
  const all = [...places.values()];
  return (
    all.find(
      (place) =>
        compareDecimal(
          sumLots(place.map((lot) => ({ quantity: lot.onHand ?? "0" }))),
          quantity,
        ) >= 0,
    ) ??
    all[0] ??
    []
  );
}

const lineOf = (
  lot: Pick<ItemLotOption, "id" | "number" | "expiresOn">,
  quantity: string,
): LotLine => ({ lotId: lot.id, number: lot.number, quantity });

/** One entry per lot: the places it is in are added up. */
export function mergePlaces(lots: readonly ItemLotOption[]) {
  const merged = new Map<
    string,
    Omit<ItemLotOption, "site" | "bin"> & { places: string[] }
  >();
  for (const { site, bin, ...lot } of lots) {
    const place = bin?.code ?? site?.name;
    const known = merged.get(lot.id);
    if (!known) {
      merged.set(lot.id, { ...lot, places: place ? [place] : [] });
      continue;
    }
    known.onHand =
      known.onHand === null || lot.onHand === null
        ? null
        : addDecimal(known.onHand, lot.onHand);
    known.usable ||= lot.usable;
    if (place && !known.places.includes(place)) known.places.push(place);
  }
  return [...merged.values()];
}
