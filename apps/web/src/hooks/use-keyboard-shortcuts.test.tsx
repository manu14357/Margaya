import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  KeyboardShortcutsProvider,
  useKeyboardShortcuts,
  useRegisterShortcuts,
} from "./use-keyboard-shortcuts";

afterEach(cleanup);

describe("shortcut key normalization", () => {
  it("dispatches and unregisters mixed-case Enter registrations", () => {
    const handler = vi.fn();
    const { result } = renderHook(useKeyboardShortcuts, {
      wrapper: KeyboardShortcutsProvider,
    });
    act(() => result.current.registerShortcut("Enter", handler));
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(handler).toHaveBeenCalledOnce();
    act(() => result.current.unregisterShortcut("Enter"));
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(handler).toHaveBeenCalledOnce();
  });

  it("normalizes sequential shortcuts during registration and cleanup", () => {
    const handler = vi.fn();
    const { result } = renderHook(useKeyboardShortcuts, {
      wrapper: KeyboardShortcutsProvider,
    });
    act(() => result.current.registerSequentialShortcut("G", "Enter", handler));
    fireEvent.keyDown(document.body, { key: "g" });
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(handler).toHaveBeenCalledOnce();
    act(() => result.current.unregisterSequentialShortcut("G", "Enter"));
    fireEvent.keyDown(document.body, { key: "g" });
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(handler).toHaveBeenCalledOnce();
  });

  it("does not take Enter away from text inputs", () => {
    const handler = vi.fn();
    const { result } = renderHook(useKeyboardShortcuts, {
      wrapper: KeyboardShortcutsProvider,
    });
    act(() => result.current.registerShortcut("Enter", handler));
    const input = document.createElement("input");
    document.body.append(input);
    try {
      fireEvent.keyDown(input, { key: "Enter" });
    } finally {
      input.remove();
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("leaves single keys to a focused application widget such as a whiteboard", () => {
    const single = vi.fn();
    const sequence = vi.fn();
    const { result } = renderHook(useKeyboardShortcuts, {
      wrapper: KeyboardShortcutsProvider,
    });
    act(() => {
      result.current.registerShortcut("c", single);
      result.current.registerSequentialShortcut("p", "l", sequence);
    });
    const board = document.createElement("div");
    board.setAttribute("role", "application");
    board.tabIndex = 0;
    document.body.append(board);
    try {
      fireEvent.keyDown(board, { key: "c" });
      fireEvent.keyDown(board, { key: "p" });
      fireEvent.keyDown(board, { key: "l" });
    } finally {
      board.remove();
    }
    expect(single).not.toHaveBeenCalled();
    expect(sequence).not.toHaveBeenCalled();
  });

  it("fires letter shortcuts on Cyrillic and Greek layouts by physical key", () => {
    const single = vi.fn();
    const sequence = vi.fn();
    const palette = vi.fn();
    const { result } = renderHook(useKeyboardShortcuts, {
      wrapper: KeyboardShortcutsProvider,
    });
    act(() => {
      result.current.registerShortcut("c", single);
      result.current.registerSequentialShortcut("g", "h", sequence);
      result.current.registerModifierShortcut("Ctrl", "k", palette);
    });
    // ru: C is "с", G is "п", H is "р", K is "л".
    fireEvent.keyDown(document.body, { key: "с", code: "KeyC" });
    fireEvent.keyDown(document.body, { key: "п", code: "KeyG" });
    fireEvent.keyDown(document.body, { key: "р", code: "KeyH" });
    fireEvent.keyDown(document.body, { key: "л", code: "KeyK", ctrlKey: true });
    // el: C is "ψ", G is "γ", H is "η".
    fireEvent.keyDown(document.body, { key: "ψ", code: "KeyC" });
    fireEvent.keyDown(document.body, { key: "γ", code: "KeyG" });
    fireEvent.keyDown(document.body, { key: "η", code: "KeyH" });
    expect(single).toHaveBeenCalledTimes(2);
    expect(sequence).toHaveBeenCalledTimes(2);
    expect(palette).toHaveBeenCalledOnce();
  });

  it("keeps Latin layouts and symbols matched by the typed key", () => {
    const azertyA = vi.fn();
    const help = vi.fn();
    const { result } = renderHook(useKeyboardShortcuts, {
      wrapper: KeyboardShortcutsProvider,
    });
    act(() => {
      result.current.registerShortcut("a", azertyA);
      result.current.registerShortcut("?", help);
    });
    // AZERTY types "a" on the Q key; it must stay "a", not "q".
    fireEvent.keyDown(document.body, { key: "a", code: "KeyQ" });
    fireEvent.keyDown(document.body, { key: "?", code: "Digit7" });
    expect(azertyA).toHaveBeenCalledOnce();
    expect(help).toHaveBeenCalledOnce();
  });

  it("never fires in fields, editors or during IME composition", () => {
    const handler = vi.fn();
    const { result } = renderHook(useKeyboardShortcuts, {
      wrapper: KeyboardShortcutsProvider,
    });
    act(() => result.current.registerShortcut("c", handler));
    const input = document.createElement("input");
    const editor = document.createElement("div");
    editor.className = "ProseMirror";
    editor.setAttribute("contenteditable", "true");
    const child = document.createElement("p");
    editor.append(child);
    document.body.append(input, editor);
    try {
      fireEvent.keyDown(input, { key: "с", code: "KeyC" });
      fireEvent.keyDown(child, { key: "ψ", code: "KeyC" });
      fireEvent.keyDown(document.body, {
        key: "с",
        code: "KeyC",
        isComposing: true,
      });
    } finally {
      input.remove();
      editor.remove();
    }
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("scan guard", () => {
  function setup() {
    const go = vi.fn();
    const single = vi.fn();
    const { result } = renderHook(useKeyboardShortcuts, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <KeyboardShortcutsProvider scanGuard>
          {children}
        </KeyboardShortcutsProvider>
      ),
    });
    act(() => {
      result.current.registerSequentialShortcut("g", "a", go);
      result.current.registerShortcut("c", single);
    });
    return { go, single };
  }

  /** Types keys `gapMs` apart, as a person (slow) or a scanner (fast). */
  function typeKeys(keys: string[], gapMs: number) {
    for (const key of keys) {
      fireEvent.keyDown(document.body, { key });
      act(() => vi.advanceTimersByTime(gapMs));
    }
    act(() => vi.advanceTimersByTime(500));
  }

  it("keeps a person's single keys and sequences working", () => {
    vi.useFakeTimers();
    try {
      const { go, single } = setup();
      typeKeys(["g", "a"], 150);
      expect(go).toHaveBeenCalledOnce();
      typeKeys(["c"], 150);
      expect(single).toHaveBeenCalledOnce();
      // Two keys rolled over quickly still count as a sequence.
      typeKeys(["g", "a"], 20);
      expect(go).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a lower-case scan without Shift, Enter included", () => {
    vi.useFakeTimers();
    try {
      const { go, single } = setup();
      typeKeys([..."ga-0001c", "Enter"], 5);
      expect(go).not.toHaveBeenCalled();
      expect(single).not.toHaveBeenCalled();
      // After the scan, shortcuts work again.
      typeKeys(["c"], 150);
      expect(single).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("provider stability", () => {
  it("settles when a consumer registers an inline config on every render", () => {
    let renders = 0;
    const handler = vi.fn();
    function Consumer() {
      renders += 1;
      // A new object each render, as most callers write it.
      useRegisterShortcuts({ shortcuts: { x: handler } });
      return null;
    }
    render(
      <KeyboardShortcutsProvider scanGuard>
        <Consumer />
      </KeyboardShortcutsProvider>,
    );
    expect(renders).toBeLessThan(10);
  });
});
