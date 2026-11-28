// Reads a page editor's document for the side panel: the outline (H1-H6)
// and the text of each text block (for the statistics).

type DocNode = {
  type: { name: string };
  attrs: Record<string, unknown>;
  textContent: string;
  isTextblock: boolean;
  descendants: (
    callback: (node: DocNode, pos: number) => boolean | undefined,
  ) => void;
};

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export type OutlineHeading = { level: HeadingLevel; text: string; pos: number };

function isHeadingLevel(level: number): level is HeadingLevel {
  return Number.isInteger(level) && level >= 1 && level <= 6;
}

export function outlineFromDoc(doc: DocNode): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const level = Number(node.attrs.level);
      const text = node.textContent.trim();
      if (isHeadingLevel(level) && text) {
        headings.push({ level, text, pos });
      }
      return false;
    }
    return undefined;
  });
  return headings;
}

export function textBlocksFromDoc(doc: DocNode): string[] {
  const blocks: string[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) {
      blocks.push(node.textContent);
      return false;
    }
    return undefined;
  });
  return blocks;
}

type JsonNode = {
  type?: string;
  attrs?: Record<string, unknown>;
  text?: string;
  content?: JsonNode[];
};

function jsonText(node: JsonNode): string {
  if (typeof node.text === "string") return node.text;
  return (node.content ?? []).map(jsonText).join("");
}

/**
 * The H1-H6 headings of a page document in JSON (the canvas view reads the
 * live Yjs document this way, with no editor mounted). `pos` numbers the
 * headings in order; `block` is the index of the top-level block holding
 * each one, which is what switching back to the page jumps to.
 */
export function outlineFromJson(
  doc: JsonNode,
): (OutlineHeading & { block: number })[] {
  const headings: (OutlineHeading & { block: number })[] = [];
  const visit = (node: JsonNode, block: number) => {
    if (node.type === "heading") {
      const level = Number(node.attrs?.level);
      const text = jsonText(node).trim();
      if (isHeadingLevel(level) && text) {
        headings.push({ level, text, pos: headings.length, block });
      }
      return;
    }
    for (const child of node.content ?? []) visit(child, block);
  };
  (doc.content ?? []).forEach((node, index) => {
    visit(node, index);
  });
  return headings;
}
