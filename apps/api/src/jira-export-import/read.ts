import { createReadStream } from "node:fs";
import { ImportFailure } from "../import-run/failure";
import type { JiraLink } from "../jira-import/issues";
import { linkKindOf } from "../jira-import/issues";
import {
  issueFromJson,
  issueFromXmlItem,
  type JiraExportIssue,
  type ReadNotes,
  type XmlNode,
} from "./issue";
import { createJsonSplitter, type JsonPath } from "./json-stream";
import { createXmlParser } from "./xml";

// Reads an export file from disk in pieces and hands on its issues a batch
// at a time, so neither the file nor its issues are ever all in memory.

export const EXPORT_FILE_BYTES = 30 * 1024 * 1024;
const BATCH = 50;
const CHUNK_BYTES = 256 * 1024;
/** The text of one issue of an XML export, with its comments. */
const MAX_ITEM_CHARS = 16 * 1024 * 1024;

export const READ_MESSAGES = {
  unknown:
    "This file is neither a JSON nor an XML export. Export the issues as JSON or XML and try again.",
  notIssues:
    "This XML file is not an issue export: it has no issues. Use the XML export of the issue list.",
  noIssues: "The file has no issues",
  itemTooLarge: "One issue of this file is too large to read",
};

/** A link the file lists apart from its issues, by issue id or key. */
export type LooseLink = { name: string; source: string; target: string };

export type ExportBatch = {
  issues: JiraExportIssue[];
};

export type ExportReader = {
  format: "json" | "xml";
  batches: AsyncGenerator<ExportBatch>;
  /** Links listed apart from the issues; complete once `batches` ends. */
  looseLinks: LooseLink[];
};

async function firstCharacter(path: string): Promise<string> {
  const stream = createReadStream(path, { encoding: "utf8", end: 4095 });
  let head = "";
  for await (const chunk of stream) head += chunk;
  return head.replace(/^﻿/, "").trimStart().charAt(0);
}

function chunksOf(path: string) {
  return createReadStream(path, {
    encoding: "utf8",
    highWaterMark: CHUNK_BYTES,
  }) as AsyncIterable<string>;
}

const isIndex = (value: unknown) => typeof value === "number";

/** Where the two JSON layouts keep what the import reads. */
function kindOf(path: JsonPath): "issue" | "link" | "user" | null {
  const [a, b, c, d] = path;
  if (path.length === 1 && isIndex(a)) return "issue";
  if (path.length === 2 && isIndex(b)) {
    if (a === "issues") return "issue";
    if (a === "links") return "link";
    if (a === "users") return "user";
  }
  if (path.length === 4 && a === "projects" && isIndex(b) && isIndex(d)) {
    if (c === "issues") return "issue";
  }
  return null;
}

async function* readJson(
  path: string,
  notes: ReadNotes,
  looseLinks: LooseLink[],
): AsyncGenerator<ExportBatch> {
  const emails = new Map<string, string>();
  const names = new Map<string, string>();
  const users = { emails, names };
  let pending: JiraExportIssue[] = [];
  let line = 0;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const splitter = createJsonSplitter(
    (at) => kindOf(at) !== null,
    (at, value) => {
      const kind = kindOf(at);
      if (kind === "issue") {
        line += 1;
        pending.push(issueFromJson(value, line, users, notes));
      } else if (kind === "link") {
        if (looseLinks.length >= 20_000) return;
        const source = text(value.sourceId);
        const target = text(value.destinationId);
        if (source && target) {
          looseLinks.push({ name: text(value.name), source, target });
        }
      } else if (kind === "user" && names.size < 20_000) {
        // Issues name people by login.
        const login = text(value.name);
        const email = text(value.email).trim();
        const name = text(value.fullname).trim();
        if (login && email) emails.set(login, email);
        if (login && (name || email)) names.set(login, name || email);
      }
    },
  );
  for await (const chunk of chunksOf(path)) {
    splitter.write(chunk);
    while (pending.length >= BATCH) {
      yield { issues: pending.slice(0, BATCH) };
      pending = pending.slice(BATCH);
    }
  }
  splitter.end();
  if (pending.length > 0) yield { issues: pending };
  if (line === 0) throw new ImportFailure(READ_MESSAGES.noIssues);
}

async function* readXml(
  path: string,
  notes: ReadNotes,
): AsyncGenerator<ExportBatch> {
  let pending: JiraExportIssue[] = [];
  let line = 0;
  let root = "";
  // The issue being read, as a small tree; nothing outside an item is kept.
  const stack: XmlNode[] = [];
  let itemChars = 0;
  const parser = createXmlParser({
    open(name, attributes) {
      if (!root) root = name;
      if (stack.length === 0) {
        if (name !== "item") return;
        itemChars = 0;
        stack.push({ name, attributes, text: "", children: [] });
        return;
      }
      // Elements count too: an issue of a million empty tags is refused.
      itemChars += name.length + 64;
      for (const key in attributes) {
        itemChars += key.length + (attributes[key] as string).length;
      }
      if (itemChars > MAX_ITEM_CHARS) {
        throw new ImportFailure(READ_MESSAGES.itemTooLarge);
      }
      const node: XmlNode = { name, attributes, text: "", children: [] };
      (stack[stack.length - 1] as XmlNode).children.push(node);
      stack.push(node);
    },
    text(value) {
      const node = stack[stack.length - 1];
      if (!node) return;
      itemChars += value.length;
      if (itemChars > MAX_ITEM_CHARS) {
        throw new ImportFailure(READ_MESSAGES.itemTooLarge);
      }
      node.text += value;
    },
    close() {
      const node = stack.pop();
      if (node && stack.length === 0) {
        line += 1;
        pending.push(issueFromXmlItem(node, line, notes));
      }
    },
  });
  for await (const chunk of chunksOf(path)) {
    parser.write(chunk);
    if (root && root !== "rss") {
      throw new ImportFailure(READ_MESSAGES.notIssues);
    }
    while (pending.length >= BATCH) {
      yield { issues: pending.slice(0, BATCH) };
      pending = pending.slice(BATCH);
    }
  }
  parser.end();
  if (pending.length > 0) yield { issues: pending };
  if (line === 0) throw new ImportFailure(READ_MESSAGES.notIssues);
}

/** Opens an export: JSON when it starts with a bracket, XML with a tag. */
export async function openExport(
  path: string,
  notes: ReadNotes,
): Promise<ExportReader> {
  const first = await firstCharacter(path);
  const looseLinks: LooseLink[] = [];
  if (first === "{" || first === "[") {
    return {
      format: "json",
      batches: readJson(path, notes, looseLinks),
      looseLinks,
    };
  }
  if (first === "<") {
    return { format: "xml", batches: readXml(path, notes), looseLinks };
  }
  throw new ImportFailure(READ_MESSAGES.unknown);
}

/** The loose links of a JSON import file, as links of their source issue. */
export function linksByIssue(
  looseLinks: readonly LooseLink[],
): Map<string, { parent: boolean; link: JiraLink | null; target: string }[]> {
  const bySource = new Map<
    string,
    { parent: boolean; link: JiraLink | null; target: string }[]
  >();
  for (const loose of looseLinks) {
    const name = loose.name.trim().toLowerCase();
    const parent = name === "sub-task-link" || name === "jira_subtask_link";
    const kind = parent ? null : linkKindOf(loose.name);
    if (!parent && !kind) continue;
    const entries = bySource.get(loose.source) ?? [];
    entries.push({
      parent,
      target: loose.target,
      link: kind ? { kind, direction: "outward", key: loose.target } : null,
    });
    bySource.set(loose.source, entries);
  }
  return bySource;
}
