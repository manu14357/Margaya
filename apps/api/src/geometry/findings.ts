import { eq } from "drizzle-orm";
import db from "../database";
import { geometryModelTable } from "../database/schema";
import type { Proposal } from "../drawing/proposals";
import { readStored } from "./stored";
import type { ModelDimension } from "./types";

// The dimensions and tolerances a design program wrote into a 3D model, as
// findings for a drawing's balloons. They come from the file itself, so the
// numbers are exact; a person still decides which ones are inspected.

const FEATURES: Record<string, Proposal["feature"]> = {
  linear: "linear",
  length: "linear",
  thickness: "linear",
  diameter: "diameter",
  radius: "radius",
  angle: "angle",
};

const tidy = (value: number) => Number(value.toFixed(6));
const plain = (text: string) => text.replace(/\s+/g, " ").trim();

function toProposal(found: ModelDimension, quantity: number): Proposal {
  const base = { ref: found.id, text: plain(found.text), quantity };
  const { nominal, lower, upper } = found;
  if (found.kind === "note") {
    return { ...base, feature: "note", kind: "pass_fail" };
  }
  if (found.kind === "tolerance") {
    return {
      ...base,
      feature: "geometric",
      kind: upper === null ? "pass_fail" : "number",
      // What is measured is how far the shape is off: 0 up to the zone.
      nominal: null,
      lowerLimit: null,
      upperLimit: upper,
      unit: found.unit ?? "mm",
    };
  }
  return {
    ...base,
    feature: FEATURES[found.type] ?? "other",
    kind: nominal === null ? "pass_fail" : "number",
    nominal,
    lowerLimit:
      nominal === null || lower === null ? null : tidy(nominal + lower),
    upperLimit:
      nominal === null || upper === null ? null : tidy(nominal + upper),
    unit: found.unit ?? "mm",
  };
}

/**
 * A datum names a surface and is nothing to measure, so it is left out. The
 * same callout on several places of one part becomes one with a quantity,
 * the way a drawing writes "4x".
 */
export function dimensionProposals(
  dimensions: readonly ModelDimension[],
): Proposal[] {
  const groups = new Map<string, { first: ModelDimension; count: number }>();
  for (const dimension of dimensions) {
    if (dimension.kind === "datum" || !plain(dimension.text)) continue;
    const key = [
      dimension.kind,
      dimension.type,
      plain(dimension.text),
      [...dimension.partIds].sort().join(","),
    ].join("|");
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { first: dimension, count: 1 });
  }
  return [...groups.values()].map(({ first, count }) =>
    toProposal(first, count),
  );
}

/**
 * The findings of a record's model file; null when the file was not read by
 * the geometry service (yet), which is not the same as a file without any.
 */
export async function modelProposals(
  fileId: string,
): Promise<Proposal[] | null> {
  const [model] = await db
    .select()
    .from(geometryModelTable)
    .where(eq(geometryModelTable.fileId, fileId))
    .limit(1);
  if (!model?.finishedAt || !model.summary) return null;
  return dimensionProposals((await readStored(model, "pmi")) ?? []);
}
