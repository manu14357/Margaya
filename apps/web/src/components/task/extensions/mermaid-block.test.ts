import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("mermaid", () => ({
  default: { initialize: vi.fn(), render: mocks.render },
}));
vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.toastError, info: vi.fn(), success: vi.fn() },
}));
vi.mock("@/lib/i18n", () => ({ i18n: { t: (key: string) => key } }));

const { MermaidBlock } = await import("./mermaid-block");

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
  vi.clearAllMocks();
});

function mount(code: string, language = "mermaid") {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [StarterKit, MermaidBlock],
    content: {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language },
          content: [{ type: "text", text: code }],
        },
      ],
    },
  });
  return element;
}

describe("Mermaid block", () => {
  it("shows a parse error under the block instead of a toast", async () => {
    mocks.render.mockImplementation(async (id: string) => {
      // Like the library, a failed render leaves its scratch container.
      const scratch = document.createElement("div");
      scratch.id = `d${id}`;
      document.body.append(scratch);
      throw new Error(
        "Parse error on line 2:\nA -->\n-----^\nExpecting 'NODE'",
      );
    });
    const element = mount("graph TD\nA -->");

    await vi.waitFor(() => {
      expect(
        element.querySelector('.margaya-mermaid-preview[data-state="error"]'),
      ).not.toBeNull();
    });
    const preview = element.querySelector(".margaya-mermaid-preview");
    expect(preview?.textContent).toContain(
      "tasks:detail.editor.mermaid.renderFailed",
    );
    expect(preview?.textContent).toContain("Parse error on line 2:");
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(document.querySelector('[id^="dmargaya-mermaid-"]')).toBeNull();
  });

  it("stays quiet for a plain code block that only looks like a diagram", async () => {
    mocks.render.mockRejectedValue(new Error("Parse error"));
    const element = mount("graph is a word here", "");

    await vi.waitFor(() => expect(mocks.render).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(element.querySelector(".margaya-mermaid-preview")).toBeNull();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});
