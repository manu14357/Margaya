import { ImportFailure } from "../import-run/failure";

// A small streaming XML reader for export files: it is fed text in chunks
// and reports elements as they open and close, so a file is never held in
// memory as a tree. It reads data, not documents: a DOCTYPE is refused
// outright, so there are no entity declarations to expand and nothing
// external to fetch; only the five built-in entities and character
// references are decoded. Depth, name, tag and attribute sizes are bounded.

export const XML_LIMITS = {
  depth: 64,
  /** One tag with its attributes, a comment, or a processing instruction. */
  markupChars: 256 * 1024,
  nameChars: 256,
  attributes: 128,
};

export const XML_MESSAGES = {
  doctype:
    "This XML file declares a document type, which is not accepted. Export the file again without one.",
  malformed: "This file can't be read as XML",
  tooDeep: "This XML file is nested too deeply to read",
  tooLarge: "This XML file has a tag that is too large to read",
};

export type XmlAttributes = Record<string, string>;

export type XmlHandler = {
  open(name: string, attributes: XmlAttributes): void;
  /** Character data, in pieces: one text may arrive as several calls. */
  text(value: string): void;
  close(name: string): void;
};

const BUILT_IN: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
const ENTITY = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{0,31});/g;
const NAME = /^[A-Za-z_:][A-Za-z0-9_:.-]*$/;
const ATTRIBUTE =
  /\s+([A-Za-z_:][A-Za-z0-9_:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

/** Decodes the built-in entities and character references; nothing else. */
export function decodeXmlText(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(ENTITY, (whole, body: string) => {
    if (body[0] !== "#") return BUILT_IN[body] ?? whole;
    const code =
      body[1] === "x"
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
    // Control characters XML forbids and code points that don't exist.
    const allowed =
      code === 0x9 ||
      code === 0xa ||
      code === 0xd ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      (code >= 0x10000 && code <= 0x10ffff);
    return allowed ? String.fromCodePoint(code) : "";
  });
}

function fail(message: string): never {
  throw new ImportFailure(message);
}

/** The end of the tag that starts at `from`, skipping quoted `>`. */
function tagEnd(buffer: string, from: number): number {
  let quote = "";
  for (let index = from; index < buffer.length; index++) {
    const char = buffer[index];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return index;
    }
  }
  return -1;
}

export function createXmlParser(handler: XmlHandler) {
  let buffer = "";
  const open: string[] = [];
  let ended = false;
  let sawRoot = false;

  const startTag = (source: string) => {
    if (source.length > XML_LIMITS.markupChars) fail(XML_MESSAGES.tooLarge);
    const selfClosing = source.endsWith("/");
    const body = selfClosing ? source.slice(0, -1) : source;
    const nameEnd = body.search(/[\s]/);
    const name = nameEnd === -1 ? body : body.slice(0, nameEnd);
    if (name.length > XML_LIMITS.nameChars || !NAME.test(name)) {
      fail(XML_MESSAGES.malformed);
    }
    const attributes: XmlAttributes = Object.create(null);
    let count = 0;
    let position = name.length;
    while (position < body.length) {
      ATTRIBUTE.lastIndex = position;
      const match = ATTRIBUTE.exec(body);
      if (!match) {
        if (body.slice(position).trim() === "") break;
        fail(XML_MESSAGES.malformed);
      }
      count += 1;
      if (count > XML_LIMITS.attributes) fail(XML_MESSAGES.tooLarge);
      const key = match[1] as string;
      if (key in attributes) fail(XML_MESSAGES.malformed);
      attributes[key] = decodeXmlText(match[2] ?? match[3] ?? "");
      position = ATTRIBUTE.lastIndex;
    }
    if (open.length === 0) {
      if (sawRoot) fail(XML_MESSAGES.malformed);
      sawRoot = true;
    }
    if (open.length >= XML_LIMITS.depth) fail(XML_MESSAGES.tooDeep);
    open.push(name);
    handler.open(name, attributes);
    if (selfClosing) {
      open.pop();
      handler.close(name);
    }
  };

  const text = (value: string) => {
    if (!value) return;
    if (open.length === 0) {
      // Only white space may stand outside the root element.
      if (value.trim() !== "" && value !== "\uFEFF") {
        fail(XML_MESSAGES.malformed);
      }
      return;
    }
    handler.text(decodeXmlText(value));
  };

  /** Consumes what is complete in the buffer; keeps the unfinished tail. */
  const drain = (final: boolean) => {
    let position = 0;
    for (;;) {
      const lt = buffer.indexOf("<", position);
      if (lt === -1) {
        // Hold back a possibly unfinished entity at the very end.
        let end = buffer.length;
        if (!final) {
          const amp = buffer.lastIndexOf("&", end);
          if (amp >= position && end - amp < 40 && !buffer.includes(";", amp)) {
            end = amp;
          }
        }
        text(buffer.slice(position, end));
        position = end;
        break;
      }
      text(buffer.slice(position, lt));
      position = lt;
      const rest = buffer.length - lt;

      if (buffer.startsWith("<!--", lt)) {
        const end = buffer.indexOf("-->", lt + 4);
        if (end === -1) break;
        position = end + 3;
      } else if (buffer.startsWith("<![CDATA[", lt)) {
        const end = buffer.indexOf("]]>", lt + 9);
        if (end === -1) {
          // Hand on what has arrived, so a long section is never buffered.
          const safe = buffer.length - 2;
          if (safe > lt + 9) {
            if (open.length === 0) fail(XML_MESSAGES.malformed);
            handler.text(buffer.slice(lt + 9, safe));
            buffer = `<![CDATA[${buffer.slice(safe)}`;
            position = 0;
          }
          break;
        }
        if (open.length === 0) fail(XML_MESSAGES.malformed);
        handler.text(buffer.slice(lt + 9, end));
        position = end + 3;
      } else if (buffer.startsWith("<?", lt)) {
        const end = buffer.indexOf("?>", lt + 2);
        if (end === -1) break;
        position = end + 2;
      } else if (buffer.startsWith("<!", lt)) {
        // Too short to tell a comment or CDATA from a declaration yet.
        if (rest < 9 && !final) break;
        fail(
          /^<!DOCTYPE/i.test(buffer.slice(lt, lt + 9))
            ? XML_MESSAGES.doctype
            : XML_MESSAGES.malformed,
        );
      } else if (buffer.startsWith("</", lt)) {
        const end = buffer.indexOf(">", lt + 2);
        if (end === -1) break;
        const name = buffer.slice(lt + 2, end).trim();
        if (open.pop() !== name) fail(XML_MESSAGES.malformed);
        handler.close(name);
        position = end + 1;
      } else {
        if (rest < 2 && !final) break;
        const end = tagEnd(buffer, lt + 1);
        if (end === -1) break;
        startTag(buffer.slice(lt + 1, end));
        position = end + 1;
      }
    }
    buffer = buffer.slice(position);
    // What is left is one unfinished piece of markup (text is handed on).
    if (
      buffer.length > XML_LIMITS.markupChars &&
      !buffer.startsWith("<![CDATA[")
    ) {
      fail(XML_MESSAGES.tooLarge);
    }
  };

  return {
    write(chunk: string) {
      if (ended) return;
      buffer += chunk;
      drain(false);
    },
    end() {
      if (ended) return;
      ended = true;
      drain(true);
      if (buffer.trim() !== "" || open.length > 0 || !sawRoot) {
        fail(XML_MESSAGES.malformed);
      }
    },
  };
}
