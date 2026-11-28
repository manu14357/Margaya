import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import {
  IgnoreInertMutations,
  isInertAttributeMutation,
} from "./ignore-inert-mutations";

type Observer = {
  registerMutation: (
    mutation: Partial<MutationRecord>,
    added: Node[],
  ) => { from: number; to: number } | null;
};

const editors: Editor[] = [];

function makeEditor(withFilter: boolean) {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: withFilter ? [StarterKit, IgnoreInertMutations] : [StarterKit],
    content: "<p>one</p><p>two</p>",
  });
  editors.push(editor);
  const observer = (editor.view as unknown as { domObserver: Observer })
    .domObserver;
  const paragraph = editor.view.dom.querySelector("p") as HTMLElement;
  return { editor, observer, paragraph };
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.innerHTML = "";
});

describe("isInertAttributeMutation", () => {
  it("matches only the focus trap's attributes", () => {
    const of = (attributeName: string, type = "attributes") =>
      isInertAttributeMutation({
        type,
        attributeName,
      } as unknown as MutationRecord);
    expect(of("aria-hidden")).toBe(true);
    expect(of("inert")).toBe(true);
    expect(of("data-floating-ui-inert")).toBe(true);
    expect(of("class")).toBe(false);
    expect(of("aria-hidden", "childList")).toBe(false);
  });
});

describe("IgnoreInertMutations", () => {
  it("drops aria-hidden and inert changes on the editor's own blocks", () => {
    const { observer, paragraph } = makeEditor(true);
    for (const attributeName of ["aria-hidden", "inert"]) {
      expect(
        observer.registerMutation(
          { type: "attributes", attributeName, target: paragraph },
          [],
        ),
      ).toBeNull();
    }
    // Other attribute changes still count as edits.
    expect(
      observer.registerMutation(
        { type: "attributes", attributeName: "class", target: paragraph },
        [],
      ),
    ).not.toBeNull();
  });

  it("is what stops the re-parse (ProseMirror alone maps it to a range)", () => {
    const { observer, paragraph } = makeEditor(false);
    expect(
      observer.registerMutation(
        { type: "attributes", attributeName: "aria-hidden", target: paragraph },
        [],
      ),
    ).not.toBeNull();
  });

  it("keeps the paragraphs and the document when a trap marks them", async () => {
    const { editor, paragraph } = makeEditor(true);
    let transactions = 0;
    editor.on("transaction", () => {
      transactions += 1;
    });
    const before = editor.getJSON();
    paragraph.setAttribute("aria-hidden", "true");
    paragraph.setAttribute("data-floating-ui-inert", "");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(editor.view.dom.querySelector("p")).toBe(paragraph);
    expect(paragraph.getAttribute("aria-hidden")).toBe("true");
    expect(editor.getJSON()).toEqual(before);
    expect(transactions).toBe(0);
  });
});
