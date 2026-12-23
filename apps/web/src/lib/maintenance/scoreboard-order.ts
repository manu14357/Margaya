type Ranked = { down: boolean; state: string };

/** Down first, then those that need attention, then the rest as given. */
export function scoreboardOrder<T extends Ranked>(items: readonly T[]): T[] {
  const rank = (item: T) => (item.down ? 0 : item.state === "alert" ? 1 : 2);
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
    .map(({ item }) => item);
}
