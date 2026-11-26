import type {
  JSONContent,
  MarkdownParseHelpers,
  MarkdownToken,
  MarkdownTokenizer,
} from "@tiptap/core";
import { escapeHtml, readTagAttributes } from "../escape.js";
import {
  cellText,
  type DatabaseData,
  type DatabaseProperty,
  type DatabasePropertyType,
  isoDate,
  newDatabaseId,
  newProperty,
  newRow,
  normalizeDatabase,
} from "./model.js";

// A database block in markdown:
//
//   <margaya-database id="…" data="{…escaped JSON…}">
//
//   | Name | Status |
//   | --- | --- |
//   | Launch | Done |
//
//   </margaya-database>
//
// The `data` attribute carries the whole database and is what Margaya reads
// back. The table between the tags is a readable copy for everyone else
// (search, AI, export, other markdown viewers), who see a plain table. When
// `data` is missing, for example markdown written by hand or by an AI, the
// table is read instead: its header becomes the properties and its lines
// the rows.

export const DATABASE_TAG = "margaya-database";

const ATTRIBUTES = String.raw`((?:\s+[a-zA-Z][\w-]*="[^"]*")*)`;
const OPEN = new RegExp(
  `^ {0,3}<${DATABASE_TAG}${ATTRIBUTES}\\s*(\\/>|>)[ \\t]*(?:<\\/${DATABASE_TAG}>[ \\t]*)?(?:\\n|$)`,
);
const SAME_LINE_CLOSE = new RegExp(`>[ \\t]*<\\/${DATABASE_TAG}>[ \\t]*$`);
const CLOSE = new RegExp(`^ {0,3}<\\/${DATABASE_TAG}>[ \\t]*$`, "m");
const STARTS = new RegExp(`^ {0,3}<${DATABASE_TAG}[\\s/>]`);

/**
 * The part of the source a database tag covers: through its closing tag.
 * The bounded parser hands block tokenizers only a paragraph's worth of
 * source, which would cut the tag off at the blank line before its table.
 */
export function databaseWindow(src: string): string | null {
  if (!STARTS.test(src)) return null;
  const open = OPEN.exec(src);
  if (!open) return null;
  if (open[2] === "/>" || SAME_LINE_CLOSE.test(open[0].trimEnd())) {
    return open[0];
  }
  const rest = src.slice(open[0].length);
  const close = CLOSE.exec(rest);
  if (!close) return open[0];
  const end = open[0].length + close.index + close[0].length;
  return src.slice(0, src[end] === "\n" ? end + 1 : end);
}

type DatabaseToken = MarkdownToken & {
  type: "pageDatabase";
  raw: string;
  attributes: Record<string, string>;
  inner: string;
};

export const databaseTokenizer: MarkdownTokenizer = {
  name: "pageDatabase",
  level: "block",
  // Like the other custom tags, it never interrupts a paragraph.
  start: () => -1,
  tokenize: (src: string) => {
    const raw = databaseWindow(src);
    if (!raw) return undefined;
    const open = OPEN.exec(raw);
    if (!open) return undefined;
    const inner = raw
      .slice(open[0].length)
      .replace(new RegExp(`<\\/${DATABASE_TAG}>[ \\t]*\\n?$`), "");
    const token: DatabaseToken = {
      type: "pageDatabase",
      raw,
      attributes: readTagAttributes(open[1] ?? ""),
      inner,
    };
    return token;
  },
};

function parseData(value: string | undefined): DatabaseData | null {
  if (!value) return null;
  try {
    return normalizeDatabase(JSON.parse(value));
  } catch {
    return null;
  }
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function parseDatabaseToken(
  token: MarkdownToken,
  _helpers?: MarkdownParseHelpers,
): JSONContent {
  const { attributes = {}, inner = "" } = token as Partial<DatabaseToken>;
  const id = ID.test(attributes.id ?? "") ? attributes.id : newDatabaseId();
  const data = parseData(attributes.data) ?? databaseFromTable(inner);
  return { type: "pageDatabase", attrs: { id, data } };
}

// ---------------------------------------------------------------------------
// The readable table

function tableCell(text: string): string {
  return text
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/</g, "\\<")
    .trim();
}

/** The database as a GFM table: every property, rows in order. */
export function databaseTable(data: DatabaseData): string {
  const properties = data.properties;
  const header = properties.map((property) => tableCell(property.name) || " ");
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${properties.map(() => "---").join(" | ")} |`,
  ];
  for (const row of data.rows) {
    const cells = properties.map((property) =>
      tableCell(cellText(data, property, row)),
    );
    lines.push(`| ${cells.join(" | ")} |`);
  }
  return lines.join("\n");
}

/** The markdown of a database block (attributes as the node holds them). */
export function databaseMarkdown(attrs: Record<string, unknown> | undefined) {
  const id = typeof attrs?.id === "string" ? attrs.id : "";
  const raw = attrs?.data;
  if (!raw) {
    return `<${DATABASE_TAG} id="${escapeHtml(id)}"></${DATABASE_TAG}>`;
  }
  const data = normalizeDatabase(raw);
  const json = escapeHtml(JSON.stringify(data));
  return [
    `<${DATABASE_TAG} id="${escapeHtml(id)}" data="${json}">`,
    "",
    databaseTable(data),
    "",
    `</${DATABASE_TAG}>`,
  ].join("\n");
}

function splitRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (char === "\\" && index + 1 < body.length) {
      current += body[index + 1];
      index += 1;
    } else if (char === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

const DELIMITER = /^\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

function columnType(values: string[]): DatabasePropertyType {
  const filled = values.filter((value) => value !== "");
  if (filled.length === 0) return "text";
  if (filled.every((value) => value === "[x]" || value === "[ ]")) {
    return "checkbox";
  }
  if (filled.every((value) => isoDate(value) !== null)) return "date";
  if (filled.every((value) => /^-?\d+(?:\.\d+)?$/.test(value))) {
    return "number";
  }
  return "text";
}

/**
 * A database from a grid of text: `header` names the properties and each
 * line of `rows` is a row. The first column is the title, the others text
 * (or numbers, checkboxes or dates when every value is one).
 */
export function databaseFromCells(
  header: string[],
  rows: string[][],
  now = new Date(),
): DatabaseData {
  const properties: DatabaseProperty[] = header.map((name, index) => {
    const values = rows.map((row) => row[index] ?? "");
    const type = index === 0 ? "title" : columnType(values);
    return newProperty(type, name, index + 1);
  });
  return normalizeDatabase({
    title: "",
    properties,
    rows: rows.map((cells, position) =>
      newRow(position + 1, {
        now,
        cells: Object.fromEntries(
          properties.map((property, index) => {
            const text = cells[index] ?? "";
            switch (property.type) {
              case "checkbox":
                return [property.id, text === "[x]"];
              case "number":
                return [property.id, text === "" ? null : Number(text)];
              default:
                return [property.id, text || null];
            }
          }),
        ),
      }),
    ),
    views: [{ id: "default", name: "", type: "table", position: 1 }],
  });
}

/**
 * A database from the first GFM table in `source`, for markdown without the
 * data attribute (see databaseFromCells). Null when there is no table.
 */
export function databaseFromTable(
  source: string,
  now = new Date(),
): DatabaseData | null {
  const lines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|"));
  const [headerLine, delimiter, ...body] = lines;
  if (!headerLine || !delimiter || !DELIMITER.test(delimiter)) return null;
  return databaseFromCells(splitRow(headerLine), body.map(splitRow), now);
}
