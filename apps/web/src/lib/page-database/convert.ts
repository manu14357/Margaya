import {
  type DatabaseData,
  databaseFromCells,
  newRow,
  normalizeDatabase,
} from "@margaya/editor-schema";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

// "Turn into database": a list or a table becomes a database block with
// the same content. Lists give one row per item (nested items too, in
// reading order), task lists add a checkbox for done; tables give one row
// per line, the header line naming the properties.

export type ConvertLabels = {
  /** The title property of a list. */
  name: string;
  /** A task list's checkbox property. */
  done: string;
  /** Names for header-less table columns, by 1-based position. */
  column: (index: number) => string;
};

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const ITEMS = new Set(["listItem", "taskItem"]);

/** Whether a block can turn into a database. */
export function canTurnIntoDatabase(node: ProseMirrorNode): boolean {
  if (node.type.name === "table") return node.childCount > 0;
  return LISTS.has(node.type.name) && node.childCount > 0;
}

function itemText(item: ProseMirrorNode): string {
  let text = "";
  item.forEach((child) => {
    if (!text && child.isTextblock) text = child.textContent;
  });
  return text.replace(/\s+/g, " ").trim();
}

function listItems(
  list: ProseMirrorNode,
  out: { text: string; checked: boolean | null }[],
) {
  list.forEach((item) => {
    if (!ITEMS.has(item.type.name)) return;
    out.push({
      text: itemText(item),
      checked:
        item.type.name === "taskItem" ? item.attrs.checked === true : null,
    });
    item.forEach((child) => {
      if (LISTS.has(child.type.name)) listItems(child, out);
    });
  });
}

function cellText(cell: ProseMirrorNode): string {
  return cell
    .textBetween(0, cell.content.size, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The database a list or table becomes; null for any other block. */
export function databaseFromBlock(
  node: ProseMirrorNode,
  labels: ConvertLabels,
  now = new Date(),
): DatabaseData | null {
  if (node.type.name === "table") {
    const lines: { header: boolean; cells: string[] }[] = [];
    node.forEach((row) => {
      const cells: string[] = [];
      let header = row.childCount > 0;
      row.forEach((cell) => {
        cells.push(cellText(cell));
        if (cell.type.name !== "tableHeader") header = false;
      });
      lines.push({ header, cells });
    });
    if (lines.length === 0) return null;
    const width = Math.max(1, ...lines.map((line) => line.cells.length));
    const [first, ...rest] = lines;
    const hasHeader = Boolean(first?.header);
    const header = Array.from({ length: width }, (_, index) => {
      const name = hasHeader ? (first?.cells[index] ?? "") : "";
      return name || (index === 0 ? labels.name : labels.column(index + 1));
    });
    const body = (hasHeader ? rest : lines).map((line) => line.cells);
    return databaseFromCells(header, body, now);
  }
  if (!LISTS.has(node.type.name)) return null;
  const items: { text: string; checked: boolean | null }[] = [];
  listItems(node, items);
  if (items.length === 0) return null;
  const tasks = node.type.name === "taskList";
  const data = databaseFromCells(
    tasks ? [labels.name, labels.done] : [labels.name],
    items.map((item) =>
      tasks ? [item.text, item.checked ? "[x]" : "[ ]"] : [item.text],
    ),
    now,
  );
  if (!tasks) return data;
  // A list of only open tasks still gets a checkbox, not a text column.
  const done = data.properties[1];
  if (!done || done.type === "checkbox") return data;
  return normalizeDatabase({
    ...data,
    properties: data.properties.map((p) =>
      p.id === done.id ? { ...p, type: "checkbox" } : p,
    ),
    rows: data.rows.map((row, index) =>
      newRow(row.position, {
        id: row.id,
        now,
        cells: {
          ...row.cells,
          [done.id]: items[index]?.checked === true,
        },
      }),
    ),
  });
}
