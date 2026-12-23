import { z } from "zod";

// Saved configurations in a workspace restore. The restore gives every id
// inside the frozen JSON its new value, but an id the archive doesn't hold
// stays as it was. A configuration's materials become a work order's parts,
// so a changed archive could otherwise pull in an item of another
// workspace: every item it names has to be in the archive, and the JSON has
// to have the shape the rest of the code reads.

const decimal = z
  .string()
  .max(80)
  .regex(/^\d+(\.\d+)?$/);
const item = z.string().min(1).max(128);
const text = z.string().max(10_000);

const frozen = z.object({
  answers: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.null()]),
  ),
  bom: z.array(
    z.object({
      componentItemId: item,
      number: text,
      name: text,
      quantity: decimal,
      unitCode: text.nullable(),
      lineType: text,
      operationName: text.nullable(),
    }),
  ),
  routing: z.array(
    z.object({
      methodOperationId: item,
      name: text,
      setupMinutes: decimal,
      runMinutes: decimal,
    }),
  ),
  materials: z.array(
    z.object({
      itemId: item,
      quantityPer: decimal,
      scrapPercent: decimal,
      consume: z.enum(["manual", "backflush"]),
      methodOperationId: item.nullable(),
      note: text.nullable(),
    }),
  ),
  price_lines: z.array(
    z.object({ label: text, amount: z.string().regex(/^-?\d+(\.\d+)?$/) }),
  ),
});

/** Whether an archived configuration may be restored. */
export function restorableConfiguration(
  row: Readonly<Record<string, unknown>>,
  hasItem: (id: string) => boolean,
): boolean {
  const parsed = frozen.safeParse(row);
  if (!parsed.success) return false;
  const { bom, materials } = parsed.data;
  return (
    bom.every((line) => hasItem(line.componentItemId)) &&
    materials.every((line) => hasItem(line.itemId))
  );
}
