import {
  createDatabase,
  type DatabaseData,
  newRow,
  normalizeDatabase,
  readDatabase,
  rowValue,
} from "@margaya/editor-schema";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { PageDatabaseBlock } from "./page-database-extension";

// The table view's page-table tools (row and column moves, deleting the
// block) and the things around them that broke: editing in place, focus
// after an edit, and live regions inside the editor.

const toastCalls = vi.hoisted(
  () => [] as { title: string; action?: { onClick?: () => void } }[],
);

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: () => null,
}));
vi.mock("@/hooks/mutations/page/use-create-page", () => ({
  useCreatePage: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/queries/page/use-get-pages", () => ({
  useGetPages: () => ({ data: undefined, isFetching: false }),
}));
vi.mock("@/hooks/mutations/page/use-update-page", () => ({
  useUpdatePage: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/use-mention-members", () => ({
  useMentionMembers: () => [{ id: "u1", label: "Ann", image: null }],
}));
vi.mock("@/lib/toast", () => {
  const add = (
    title: string,
    options?: { action?: { onClick?: () => void } },
  ) => {
    toastCalls.push({ title, action: options?.action });
    return "t";
  };
  return {
    toast: Object.assign(add, {
      message: add,
      success: add,
      error: add,
      info: add,
      warning: add,
    }),
  };
});

afterEach(() => {
  cleanup();
  toastCalls.length = 0;
});

const LABELS = {
  name: "Name",
  status: "Status",
  statusOptions: ["To do", "Doing", "Done"] as [string, string, string],
  date: "Date",
  view: "View",
};

function Harness({
  doc,
  onEditor,
}: {
  doc: Y.Doc;
  onEditor: (editor: Editor) => void;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ trailingNode: false, undoRedo: false }),
      Collaboration.configure({ document: doc }),
      PageDatabaseBlock({
        getYDoc: () => doc,
        workspaceId: "w1",
        projectId: "p1",
        pageId: "page1",
        userId: "u1",
        publicView: false,
      }),
    ],
  });
  useEffect(() => {
    if (editor) onEditor(editor);
  }, [editor, onEditor]);
  return <EditorContent editor={editor} />;
}

/** A live page: a paragraph, then the database "db1" holding `data`. */
async function livePage(data: DatabaseData) {
  const doc = new Y.Doc();
  let current: Editor | null = null;
  render(
    <Harness
      doc={doc}
      onEditor={(editor) => {
        current = editor;
      }}
    />,
  );
  await waitFor(() => expect(current).not.toBeNull());
  const editor = current as unknown as Editor;
  act(() => {
    editor.commands.setContent({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Intro" }] },
        { type: "pageDatabase", attrs: { id: "db1", data } },
        { type: "paragraph" },
      ],
    });
  });
  await waitFor(() => expect(readDatabase(doc, "db1")).not.toBeNull());
  return { doc, editor, read: () => readDatabase(doc, "db1") as DatabaseData };
}

function tableData(names: string[]) {
  const base = createDatabase("table", LABELS);
  const title = base.properties[0]?.id ?? "";
  return normalizeDatabase({
    ...base,
    rows: names.map((name, index) => ({
      ...newRow(index + 1),
      id: `r${index + 1}`,
      cells: { [title]: name },
    })),
  });
}

function namesIn(data: DatabaseData) {
  const title = data.properties[0];
  return [...data.rows]
    .sort((a, b) => a.position - b.position)
    .map((row) => (title ? rowValue(row, title) : null));
}

async function openRowMenu(index: number) {
  const handles = await screen.findAllByRole("button", {
    name: "pages:database.row.menu",
  });
  fireEvent.click(handles[index] as HTMLElement);
  return screen.findByRole("menu");
}

describe("live regions stay out of the editor", () => {
  it.each(["table", "kanban", "calendar"] as const)(
    "puts no aria-live element inside the page in a %s view",
    async (type) => {
      await livePage(
        normalizeDatabase({ ...createDatabase(type, LABELS), rows: [] }),
      );
      await screen.findByRole("region", { name: "pages:database.ariaLabel" });
      const editor = document.querySelector(".ProseMirror");
      expect(editor).not.toBeNull();
      expect(editor?.querySelectorAll("[aria-live]")).toHaveLength(0);
    },
  );

  it("opens the row dialog without hiding the editor's own text", async () => {
    await livePage(tableData(["One"]));
    const [expand] = await screen.findAllByRole("button", {
      name: "pages:database.row.expand",
    });
    fireEvent.click(expand as HTMLElement);
    const dialog = await screen.findByRole("dialog");
    // Still the same dialog a moment later: nothing re-created the block.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(document.querySelectorAll(".margaya-db")).toHaveLength(1);
  });
});

describe("row tools", () => {
  it("moves a row down and up from its menu", async () => {
    const { read } = await livePage(tableData(["One", "Two", "Three"]));
    let menu = await openRowMenu(0);
    fireEvent.click(
      within(menu).getByRole("menuitem", {
        name: /pages:database.row.moveDown/,
      }),
    );
    await waitFor(() =>
      expect(namesIn(read())).toEqual(["Two", "One", "Three"]),
    );
    menu = await openRowMenu(2);
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: /pages:database.row.moveUp/ }),
    );
    await waitFor(() =>
      expect(namesIn(read())).toEqual(["Two", "Three", "One"]),
    );
  });

  it("can't move the first row up, nor any row in a sorted view", async () => {
    const data = tableData(["One", "Two"]);
    const title = data.properties[0]?.id ?? "";
    await livePage(data);
    let menu = await openRowMenu(0);
    expect(
      within(menu)
        .getByRole("menuitem", { name: /pages:database.row.moveUp/ })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    cleanup();
    const sorted = {
      ...data,
      views: data.views.map((view) => ({
        ...view,
        sorts: [{ propertyId: title, direction: "asc" as const }],
      })),
    };
    await livePage(sorted);
    menu = await openRowMenu(0);
    expect(
      within(menu)
        .getByRole("menuitem", { name: /pages:database.row.moveDown/ })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    expect(
      within(menu).getByText("pages:database.row.moveSorted"),
    ).toBeTruthy();
  });

  it("moves the picked row with Alt+Shift+arrows", async () => {
    const { read } = await livePage(tableData(["One", "Two"]));
    const grid = await screen.findByRole("grid");
    fireEvent.mouseDown(screen.getByText("One"));
    fireEvent.keyDown(grid, { key: "ArrowDown", altKey: true, shiftKey: true });
    await waitFor(() => expect(namesIn(read())).toEqual(["Two", "One"]));
  });
});

describe("editing a cell", () => {
  it("edits in place with one field and no grid ring", async () => {
    await livePage(tableData(["One"]));
    const grid = await screen.findByRole("grid");
    fireEvent.mouseDown(screen.getByText("One"));
    fireEvent.keyDown(grid, { key: "x" });
    const cell = grid.querySelector(".margaya-db-td.is-editing");
    expect(cell).not.toBeNull();
    expect(cell?.classList.contains("is-active")).toBe(true);
    expect(cell?.querySelectorAll("input")).toHaveLength(1);
    expect(cell?.querySelector("input")?.value).toBe("x");
  });

  it("leaves focus where the person clicked when an edit ends", async () => {
    await livePage(tableData(["One"]));
    const grid = await screen.findByRole("grid");
    fireEvent.mouseDown(screen.getByText("One"));
    fireEvent.keyDown(grid, { key: "Enter" });
    const input = grid.querySelector("input") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    const search = screen.getByRole("textbox", {
      name: "pages:database.toolbar.search",
    });
    act(() => search.focus());
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    expect(document.activeElement).toBe(search);
  });

  it("picks the first cell when the grid gets keyboard focus", async () => {
    await livePage(tableData(["One"]));
    const grid = await screen.findByRole("grid");
    act(() => grid.focus());
    await waitFor(() =>
      expect(
        grid.querySelector(".margaya-db-td.is-active")?.textContent,
      ).toContain("One"),
    );
  });
});

describe("deleting the block", () => {
  it("removes the block and brings it back whole from the toast", async () => {
    const { editor, read } = await livePage(tableData(["One", "Two"]));
    fireEvent.click(
      await screen.findByRole("button", { name: "pages:database.block.menu" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /pages:database.block.delete/,
      }),
    );
    await waitFor(() =>
      expect(document.querySelector(".margaya-db")).toBeNull(),
    );
    const has = () => {
      let found = false;
      editor.state.doc.descendants((node) => {
        if (node.type.name === "pageDatabase") found = true;
      });
      return found;
    };
    expect(has()).toBe(false);
    const call = toastCalls.find(
      (c) => c.title === "pages:database.block.deleted",
    );
    expect(call?.action).toBeTruthy();
    act(() => call?.action?.onClick?.());
    await waitFor(() => expect(has()).toBe(true));
    await screen.findByText("Two");
    expect(namesIn(read())).toEqual(["One", "Two"]);
  });

  it("offers no block menu on a read-only page", async () => {
    const { editor } = await livePage(tableData(["One"]));
    act(() => editor.setEditable(false));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "pages:database.block.menu" }),
      ).toBeNull(),
    );
    expect(
      screen.queryByRole("button", { name: "pages:database.row.menu" }),
    ).toBeNull();
  });
});

describe("keyboard", () => {
  it("lets Tab leave the grid after its last cell", async () => {
    await livePage(tableData(["One"]));
    const grid = await screen.findByRole("grid");
    fireEvent.mouseDown(screen.getByText("One"));
    // Name, Status: Tab moves to Status, then past the end.
    expect(fireEvent.keyDown(grid, { key: "Tab" })).toBe(false);
    expect(fireEvent.keyDown(grid, { key: "Tab" })).toBe(true);
    expect(grid.querySelector(".is-active")).toBeNull();
  });
});
