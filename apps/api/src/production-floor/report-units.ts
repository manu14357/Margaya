import { compareDecimal } from "@margaya/apps";
import { HTTPException } from "hono/http-exception";
import type { PostingContext } from "../utils/posting";
import { reportQuantity } from "./operations";

/**
 * One report about several units: a row for each, all of them or none. A
 * serial unit is one piece; a batch on its own takes the whole quantity.
 */
export async function reportUnits(
  context: PostingContext,
  input: Omit<Parameters<typeof reportQuantity>[1], "lotId">,
  lotIds: readonly string[],
): Promise<string[]> {
  if (lotIds.length < 2) {
    const { id } = await reportQuantity(context, {
      ...input,
      lotId: lotIds[0],
    });
    return [id];
  }
  if (compareDecimal(input.quantity, String(lotIds.length)) !== 0) {
    throw new HTTPException(400, {
      message: "quantity: one piece for each unit named",
    });
  }
  const ids: string[] = [];
  for (const [index, lotId] of lotIds.entries()) {
    const { id } = await reportQuantity(context, {
      ...input,
      quantity: "1",
      lotId,
      // The target counts once they are all in.
      keepOpen: input.keepOpen || index < lotIds.length - 1,
    });
    ids.push(id);
  }
  return ids;
}
