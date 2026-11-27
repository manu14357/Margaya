import type { PageDocument } from "@margaya/editor-schema";
import { describe, expect, it } from "vitest";
import {
  linkedPageIds,
  sanitizePublicDocument,
} from "../../../apps/api/src/public-page/sanitize";

const doc: PageDocument = {
  type: "doc",
  content: [
    { type: "syncedPage", attrs: { pageId: "pg_pub" } },
    { type: "syncedPage", attrs: { pageId: "pg_private" } },
  ],
};

describe("public copy of synced blocks", () => {
  it("looks up the source pages like page links", () => {
    expect(linkedPageIds(doc)).toEqual(["pg_pub", "pg_private"]);
  });

  it("links a published source and hides the rest, never their content", () => {
    const clean = sanitizePublicDocument(doc, {
      assetUrl: () => null,
      publishedPage: (id) =>
        id === "pg_pub" ? { token: "tok_1", title: "Handbook" } : null,
    });
    expect(clean.content).toEqual([
      {
        type: "paragraph",
        content: [
          {
            type: "redacted",
            attrs: { kind: "page", token: "tok_1", title: "Handbook" },
          },
        ],
      },
      {
        type: "paragraph",
        content: [{ type: "redacted", attrs: { kind: "page" } }],
      },
    ]);
    expect(JSON.stringify(clean)).not.toContain("pg_p");
  });
});
