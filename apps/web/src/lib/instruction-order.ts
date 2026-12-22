import type { PosedPart } from "@margaya/file-preview";

// A suggested order for an instruction's steps, read from the model's parts
// tree: a step about parts inside an assembly comes before the step that
// fits that whole assembly, and otherwise steps follow the model's own
// order. Only proposes; the person decides. Pure.

export type OrderStep = {
  id: string;
  /**
   * The parts (or assemblies) the step is about, on the model being read.
   * Null: the step has no view on this model and keeps its place.
   */
  partIds: readonly string[] | null;
};

/**
 * The step ids in the suggested order. Steps without a view on this model
 * stay in their slots; the others fill the remaining slots.
 */
export function suggestStepOrder(
  parts: readonly PosedPart[],
  steps: readonly OrderStep[],
): string[] {
  const indexOf = new Map(parts.map((part, index) => [part.id, index]));
  // Everything strictly inside each assembly, by viewer order: an
  // assembly's parts follow it with a larger depth.
  const inside = new Map<string, Set<string>>();
  parts.forEach((part, index) => {
    if (!part.group) return;
    const under = new Set<string>();
    for (let next = index + 1; next < parts.length; next += 1) {
      const inner = parts[next] as PosedPart;
      if (inner.depth <= part.depth) break;
      under.add(inner.id);
    }
    inside.set(part.id, under);
  });

  const modelled = steps
    .map((step, order) => ({
      id: step.id,
      order,
      named: (step.partIds ?? []).filter((id) => indexOf.has(id)),
    }))
    .filter((step) => step.named.length > 0);
  if (modelled.length < 2) return steps.map((step) => step.id);

  const position = new Map(
    modelled.map((step) => [
      step.id,
      Math.min(...step.named.map((id) => indexOf.get(id) ?? 0)),
    ]),
  );
  // a before b when a is about something inside an assembly b fits.
  const before = new Map(modelled.map((step) => [step.id, new Set<string>()]));
  for (const a of modelled) {
    for (const b of modelled) {
      if (a === b) continue;
      const fits = b.named.flatMap((id) => [...(inside.get(id) ?? [])]);
      if (a.named.some((id) => fits.includes(id))) {
        before.get(b.id)?.add(a.id);
      }
    }
  }

  const rank = (step: (typeof modelled)[number]) =>
    [position.get(step.id) ?? 0, step.order] as const;
  const earlier = (
    a: (typeof modelled)[number],
    b: (typeof modelled)[number],
  ) => {
    const [pa, oa] = rank(a);
    const [pb, ob] = rank(b);
    return pa - pb || oa - ob;
  };

  const placed = new Set<string>();
  const ordered: string[] = [];
  while (ordered.length < modelled.length) {
    const left = modelled.filter((step) => !placed.has(step.id));
    const ready = left.filter((step) =>
      [...(before.get(step.id) ?? [])].every((id) => placed.has(id)),
    );
    // A loop (each about the other's assembly) is broken by model order.
    const next = (ready.length > 0 ? ready : left).sort(earlier)[0];
    if (!next) break;
    placed.add(next.id);
    ordered.push(next.id);
  }

  const queue = [...ordered];
  const slots = new Set(modelled.map((step) => step.id));
  return steps.map((step) =>
    slots.has(step.id) ? (queue.shift() ?? step.id) : step.id,
  );
}
