import { act, cleanup, renderHook } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type SlashCommand, useSlashMenu } from "./use-slash-menu";

let editor: Editor | null = null;

afterEach(() => {
  cleanup();
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

function mountEditor() {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [StarterKit],
    content: "<p></p>",
  });
  return editor;
}

const red = vi.fn();
const COMMANDS: SlashCommand[] = [
  { id: "text", label: "Text", group: "basic", search: "", run: vi.fn() },
  {
    id: "color",
    label: "Text colour",
    group: "style",
    search: "",
    children: [
      { id: "red", label: "Red text", group: "style", search: "", run: red },
      {
        id: "blue",
        label: "Blue text",
        group: "style",
        search: "",
        run: vi.fn(),
      },
    ],
    run: () => {},
  },
];

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key }));
  });
}

describe("useSlashMenu", () => {
  it("opens, navigates a submenu, goes back and stays closed after Escape", () => {
    const active = mountEditor();
    vi.spyOn(active, "isFocused", "get").mockReturnValue(true);
    const { result } = renderHook(() =>
      useSlashMenu({
        editor: active,
        commands: COMMANDS,
        canEdit: () => true,
        positionAt: () => ({ top: 0, left: 0 }),
      }),
    );

    act(() => {
      active.commands.insertContent("/");
    });
    expect(result.current.menu?.query).toBe("");
    expect(result.current.filtered.map((command) => command.id)).toEqual([
      "text",
      "color",
    ]);

    press("End");
    expect(result.current.menu?.selectedIndex).toBe(1);
    press("ArrowRight");
    expect(result.current.parent?.id).toBe("color");
    expect(result.current.filtered.map((command) => command.id)).toEqual([
      "red",
      "blue",
    ]);

    // Typing filters the submenu only by what came after entering it.
    act(() => {
      active.commands.insertContent("bl");
    });
    expect(result.current.filtered.map((command) => command.id)).toEqual([
      "blue",
    ]);
    act(() => {
      active.commands.deleteRange({
        from: active.state.selection.from - 2,
        to: active.state.selection.from,
      });
    });

    press("Escape");
    expect(result.current.parent).toBeNull();
    expect(result.current.menu).not.toBeNull();

    press("End");
    press("ArrowRight");
    press("Enter");
    expect(red).toHaveBeenCalledOnce();

    act(() => {
      active.commands.insertContent(" /");
    });
    expect(result.current.menu).not.toBeNull();
    press("Escape");
    expect(result.current.menu).toBeNull();
    act(() => {
      active.commands.insertContent("x");
    });
    expect(result.current.menu).toBeNull();
  });
});
