const CHUNK = 5000;

export function group<Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => string,
): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/** Reads or writes in pieces: a statement takes only so many parameters. */
export async function inChunks<Item, Row>(
  items: readonly Item[],
  run: (chunk: Item[]) => Promise<Row[]>,
  size = CHUNK,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let index = 0; index < items.length; index += size) {
    for (const row of await run(items.slice(index, index + size))) {
      rows.push(row);
    }
  }
  return rows;
}
