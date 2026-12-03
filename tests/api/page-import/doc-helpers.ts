import type { JSONContent } from "../../../apps/api/src/page-import/node";

/** Every node of the document, depth first. */
export function nodesOf(node: JSONContent): JSONContent[] {
  return [node, ...(node.content ?? []).flatMap(nodesOf)];
}

export function typesOf(node: JSONContent): string[] {
  return nodesOf(node).map((item) => item.type ?? "");
}

export function textOf(node: JSONContent): string {
  if (typeof node.text === "string") return node.text;
  return (node.content ?? []).map(textOf).join("");
}

/** The text that carries a mark, e.g. every bold run. */
export function marked(node: JSONContent, mark: string): string[] {
  return nodesOf(node)
    .filter((item) => item.marks?.some((entry) => entry.type === mark))
    .map((item) => item.text ?? "");
}

export function hrefsOf(node: JSONContent): string[] {
  return nodesOf(node).flatMap((item) =>
    (item.marks ?? [])
      .filter((entry) => entry.type === "link")
      .map((entry) => String(entry.attrs?.href ?? "")),
  );
}
