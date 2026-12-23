/** The line type a component allows: pure, for the unit tests. */
export function resolveLineType(
  supply: string,
  requested: string | null | undefined,
): "sub_assembly" | "kit" | "bought" | "stock" {
  if (supply === "make") return requested === "kit" ? "kit" : "sub_assembly";
  return supply === "stock" ? "stock" : "bought";
}
