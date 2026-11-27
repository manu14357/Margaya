import type { PageDocument } from "@margaya/editor-schema";
import { describe, expect, it } from "vitest";
import { sanitizePublicDocument } from "../../../apps/api/src/public-page/sanitize";

const links = {
  assetUrl: () => null,
  publishedPage: () => null,
};

describe("public copy of a database block", () => {
  it("keeps the data but drops people, row pages and unsafe links", () => {
    const doc: PageDocument = {
      type: "doc",
      content: [
        {
          type: "pageDatabase",
          attrs: {
            id: "db1",
            data: {
              title: "Roadmap",
              properties: [
                { id: "t", name: "Name", type: "title" },
                { id: "who", name: "Owner", type: "member" },
                { id: "link", name: "Link", type: "url" },
              ],
              rows: [
                {
                  id: "r1",
                  createdBy: "u1",
                  pageId: "pg1",
                  cells: {
                    t: "Launch",
                    who: ["u1"],
                    link: "javascript:alert(1)",
                  },
                },
              ],
              people: { u1: "Ann" },
            },
          },
        },
      ],
    };
    const clean = sanitizePublicDocument(doc, links);
    const node = clean.content?.[0];
    expect(node?.type).toBe("pageDatabase");
    const data = node?.attrs?.data as {
      title: string;
      people: Record<string, string>;
      rows: {
        cells: Record<string, unknown>;
        pageId: unknown;
        createdBy: unknown;
      }[];
    };
    expect(data.title).toBe("Roadmap");
    expect(data.people).toEqual({});
    expect(data.rows[0]?.cells).toEqual({ t: "Launch" });
    expect(data.rows[0]?.pageId).toBeNull();
    expect(data.rows[0]?.createdBy).toBeNull();
  });

  it("drops a database block that carries no data", () => {
    const clean = sanitizePublicDocument(
      {
        type: "doc",
        content: [{ type: "pageDatabase", attrs: { id: "db1", data: null } }],
      },
      links,
    );
    expect(clean.content).toEqual([]);
  });
});
