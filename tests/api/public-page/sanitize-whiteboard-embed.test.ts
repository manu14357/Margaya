import type { PageDocument } from "@margaya/editor-schema";
import { describe, expect, it } from "vitest";
import {
  embeddedWhiteboardIds,
  sanitizePublicDocument,
} from "../../../apps/api/src/public-page/sanitize";

const doc: PageDocument = {
  type: "doc",
  content: [
    {
      type: "whiteboardEmbed",
      attrs: { whiteboardId: "wb_pub", frameId: "f1", title: "" },
    },
    {
      type: "whiteboardEmbed",
      attrs: { whiteboardId: "wb_private", frameId: "", title: "Secret plan" },
    },
  ],
};

describe("public copy of whiteboard embeds", () => {
  it("lists the embedded boards", () => {
    expect(embeddedWhiteboardIds(doc)).toEqual(["wb_pub", "wb_private"]);
  });

  it("shows a published board by its public token only, and hides the rest", () => {
    const clean = sanitizePublicDocument(doc, {
      assetUrl: () => null,
      publishedPage: () => null,
      publishedWhiteboard: (id) =>
        id === "wb_pub" ? { token: "tok_1", title: "Roadmap" } : null,
    });
    expect(clean.content).toEqual([
      {
        type: "whiteboardEmbed",
        attrs: {
          whiteboardId: "",
          frameId: "f1",
          title: "Roadmap",
          publicToken: "tok_1",
        },
      },
      { type: "redacted", attrs: { kind: "whiteboard" } },
    ]);
    // The private board's title never reaches the public copy.
    expect(JSON.stringify(clean)).not.toContain("Secret plan");
    expect(JSON.stringify(clean)).not.toContain("wb_p");
  });

  it("hides every board when the caller has no board lookup", () => {
    const clean = sanitizePublicDocument(doc, {
      assetUrl: () => null,
      publishedPage: () => null,
    });
    expect(clean.content).toEqual([
      { type: "redacted", attrs: { kind: "whiteboard" } },
      { type: "redacted", attrs: { kind: "whiteboard" } },
    ]);
  });
});
