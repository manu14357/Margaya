import { describe, expect, it } from "vitest";
import {
  createXmlParser,
  decodeXmlText,
  XML_LIMITS,
  XML_MESSAGES,
} from "../../../apps/api/src/jira-export-import/xml";

type Event = [kind: "open" | "text" | "close", name: string, extra?: unknown];

/** Feeds `source` in pieces of `size` characters and records what is read. */
function read(source: string, size = source.length || 1) {
  const events: Event[] = [];
  const parser = createXmlParser({
    open: (name, attributes) => events.push(["open", name, { ...attributes }]),
    text: (value) => {
      const last = events[events.length - 1];
      // Text arrives in pieces: join them, so chunking doesn't show.
      if (last?.[0] === "text") last[1] += value;
      else events.push(["text", value]);
    },
    close: (name) => events.push(["close", name]),
  });
  for (let index = 0; index < source.length; index += size) {
    parser.write(source.slice(index, index + size));
  }
  parser.end();
  return events;
}

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<!-- an issue list -->
<rss version="0.92">
  <channel>
    <item>
      <key id="10001">OPS-1</key>
      <summary>Fix &lt;login&gt; &amp; sign-up &#x2014; today</summary>
      <description><![CDATA[<p>Steps & <b>details</b> ]] > done</p>]]></description>
      <status id="3" note='a "quoted" > value'/>
    </item>
  </channel>
</rss>`;

describe("createXmlParser", () => {
  it("reads elements, attributes, text, entities and CDATA", () => {
    const events = read(SAMPLE).filter(
      (event) => event[0] !== "text" || event[1].trim() !== "",
    );
    expect(events).toEqual([
      ["open", "rss", { version: "0.92" }],
      ["open", "channel", {}],
      ["open", "item", {}],
      ["open", "key", { id: "10001" }],
      ["text", "OPS-1"],
      ["close", "key"],
      ["open", "summary", {}],
      ["text", "Fix <login> & sign-up — today"],
      ["close", "summary"],
      ["open", "description", {}],
      ["text", "<p>Steps & <b>details</b> ]] > done</p>"],
      ["close", "description"],
      ["open", "status", { id: "3", note: 'a "quoted" > value' }],
      ["close", "status"],
      ["close", "item"],
      ["close", "channel"],
      ["close", "rss"],
    ]);
  });

  it("reads the same whatever the size of the pieces it is fed", () => {
    const whole = read(SAMPLE);
    for (const size of [1, 2, 3, 5, 7, 13, 64]) {
      expect(read(SAMPLE, size)).toEqual(whole);
    }
  });

  it("refuses a document type declaration, with or without entities", () => {
    const bomb = `<?xml version="1.0"?>
<!DOCTYPE lolz [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<rss><channel><item><summary>&lol3;</summary></item></channel></rss>`;
    expect(() => read(bomb)).toThrow(XML_MESSAGES.doctype);
    expect(() => read(bomb, 3)).toThrow(XML_MESSAGES.doctype);
    const external = `<!DOCTYPE rss [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss>&xxe;</rss>`;
    expect(() => read(external)).toThrow(XML_MESSAGES.doctype);
    expect(() =>
      read(`<!doctype rss SYSTEM "http://127.0.0.1/x.dtd"><rss/>`),
    ).toThrow(XML_MESSAGES.doctype);
  });

  it("never expands an entity it was not born with", () => {
    const events = read("<rss><a>&xxe; &lol3; &amp; &nbsp;</a></rss>");
    expect(events[2]).toEqual(["text", "&xxe; &lol3; & &nbsp;"]);
    expect(decodeXmlText("&#0;&#8;&#xD800;&#x110000;ok&#10;")).toBe("ok\n");
    expect(decodeXmlText("&#99999999;")).toBe("&#99999999;");
  });

  it("refuses a file nested too deeply", () => {
    const depth = XML_LIMITS.depth + 1;
    const deep = `${"<a>".repeat(depth)}${"</a>".repeat(depth)}`;
    expect(() => read(deep)).toThrow(XML_MESSAGES.tooDeep);
    const fine = `${"<a>".repeat(XML_LIMITS.depth)}${"</a>".repeat(XML_LIMITS.depth)}`;
    expect(() => read(fine)).not.toThrow();
  });

  it("refuses a tag, a comment or an attribute list that is too large", () => {
    const huge = "x".repeat(XML_LIMITS.markupChars + 10);
    expect(() => read(`<rss a="${huge}"/>`, 65536)).toThrow(
      XML_MESSAGES.tooLarge,
    );
    expect(() => read(`<rss><!-- ${huge}`, 65536)).toThrow(
      XML_MESSAGES.tooLarge,
    );
    const many = Array.from(
      { length: XML_LIMITS.attributes + 1 },
      (_, index) => `a${index}="1"`,
    ).join(" ");
    expect(() => read(`<rss ${many}/>`)).toThrow(XML_MESSAGES.tooLarge);
  });

  it("hands on long text and CDATA without holding it", () => {
    const long = "y".repeat(XML_LIMITS.markupChars * 3);
    const events = read(
      `<rss><a>${long}</a><b><![CDATA[${long}]]></b></rss>`,
      4096,
    );
    expect(events[2]).toEqual(["text", long]);
    expect(events[5]).toEqual(["text", long]);
  });

  it("refuses what is not well formed", () => {
    for (const bad of [
      "",
      "just text",
      "<rss>",
      "<rss></channel>",
      "<rss><a></rss></a>",
      "<rss/><rss/>",
      "<rss a=1/>",
      '<rss a="1" a="2"/>',
      "<rss><![CDATA[never closed</rss>",
      "<1bad/>",
      "<rss/>trailing",
      "<![CDATA[x]]><rss/>",
      "<!ELEMENT rss ANY><rss/>",
    ]) {
      expect(() => read(bad), bad).toThrow(XML_MESSAGES.malformed);
    }
  });
});
