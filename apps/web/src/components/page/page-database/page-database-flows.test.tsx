import {
  createDatabase,
  type DatabaseData,
  newProperty,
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
import type { Editor, JSONContent } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { Markdown } from "@tiptap/markdown";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import type { TFunction } from "i18next";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { localDay } from "@/lib/page-database/query";
import { PageDatabaseBlock } from "./page-database-extension";
import {
  canTurnBlockIntoDatabase,
  turnBlockIntoDatabase,
} from "./turn-into-database";

// What a person does with a database block: add a card or an entry and
// name it in place, open a row and change a property, step back with
// Ctrl+Z, see a multi-day entry span its days, turn a list into a database.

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

afterEach(() => cleanup());

const t = ((key: string, options?: { index?: number }) =>
  options?.index ? `${key}:${options.index}` : key) as unknown as TFunction;

const LABELS = {
  name: "Name",
  status: "Status",
  statusOptions: ["To do", "Doing", "Done"] as [string, string, string],
  date: "Date",
  view: "View",
};

function Harness({
  doc,
  content,
  onEditor,
}: {
  doc?: Y.Doc;
  content?: JSONContent;
  onEditor: (editor: Editor) => void;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        trailingNode: false,
        ...(doc ? { undoRedo: false } : {}),
      }),
      Markdown,
      ...(doc ? [Collaboration.configure({ document: doc })] : []),
      PageDatabaseBlock({
        getYDoc: () => doc ?? null,
        workspaceId: "w1",
        projectId: "p1",
        pageId: "page1",
        userId: "u1",
        publicView: false,
      }),
    ],
    ...(content ? { content } : {}),
  });
  useEffect(() => {
    if (editor) onEditor(editor);
  }, [editor, onEditor]);
  return <EditorContent editor={editor} />;
}

async function mount(props: { doc?: Y.Doc; content?: JSONContent }) {
  let current: Editor | null = null;
  render(
    <Harness
      {...props}
      onEditor={(editor) => {
        current = editor;
      }}
    />,
  );
  await waitFor(() => expect(current).not.toBeNull());
  return current as unknown as Editor;
}

/** A live page holding `data` under the id "db1". */
async function livePage(data: DatabaseData) {
  const doc = new Y.Doc();
  const editor = await mount({ doc });
  act(() => {
    editor.commands.setContent({
      type: "doc",
      content: [
        { type: "pageDatabase", attrs: { id: "db1", data } },
        { type: "paragraph" },
      ],
    });
  });
  await waitFor(() => expect(readDatabase(doc, "db1")).not.toBeNull());
  return { doc, editor, read: () => readDatabase(doc, "db1") as DatabaseData };
}

function titleOf(data: DatabaseData, rowId: string) {
  const title = data.properties[0];
  const row = data.rows.find((r) => r.id === rowId);
  return title && row ? rowValue(row, title) : null;
}

function kanbanData() {
  const data = createDatabase("kanban", LABELS);
  // No starter rows: the board shows only what the test adds.
  return normalizeDatabase({ ...data, rows: [] });
}

describe("naming new rows in place", () => {
  it("names a new card where it appears: type, Enter saves", async () => {
    const { read } = await livePage(kanbanData());
    const [add] = await screen.findAllByRole("button", {
      name: "pages:database.kanban.addCard",
    });
    fireEvent.click(add as HTMLElement);
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "Launch plan" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText("Launch plan")).toBeTruthy());
    const data = read();
    expect(data.rows).toHaveLength(1);
    expect(titleOf(data, data.rows[0]?.id ?? "")).toBe("Launch plan");
    expect(
      screen.queryByRole("textbox", { name: "pages:database.row.nameLabel" }),
    ).toBeNull();
  });

  it("keeps a new card untitled on Escape", async () => {
    const { read } = await livePage(kanbanData());
    const [add] = await screen.findAllByRole("button", {
      name: "pages:database.kanban.addCard",
    });
    fireEvent.click(add as HTMLElement);
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    fireEvent.change(input, { target: { value: "Never mind" } });
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() =>
      expect(screen.getByText("pages:database.row.untitled")).toBeTruthy(),
    );
    expect(titleOf(read(), read().rows[0]?.id ?? "")).toBeNull();
  });

  it("names a calendar entry added on a day", async () => {
    const data = normalizeDatabase({
      ...createDatabase("calendar", LABELS),
      rows: [],
    });
    const { read } = await livePage(data);
    const [addOnDay] = await screen.findAllByRole("button", {
      name: "pages:database.calendar.addOn",
    });
    fireEvent.click(addOnDay as HTMLElement);
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    fireEvent.change(input, { target: { value: "Offsite" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText("Offsite")).toBeTruthy());
    expect(titleOf(read(), read().rows[0]?.id ?? "")).toBe("Offsite");
  });
});

describe("the toolbar's New button", () => {
  it("adds a card to the first column and names it there", async () => {
    const { read } = await livePage(kanbanData());
    fireEvent.click(
      await screen.findByRole("button", { name: /pages:database.toolbar.new/ }),
    );
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "Toolbar card" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText("Toolbar card")).toBeTruthy());
    const data = read();
    const status = data.properties[1];
    const row = data.rows[0];
    expect(row && status ? rowValue(row, status) : null).toBe(
      status?.options[0]?.id,
    );
    // It sits in the first column ("To do").
    const column = screen.getByText("Toolbar card").closest("section");
    expect(column?.getAttribute("aria-label")).toBe("To do");
  });

  it("adds a calendar row on today and names it in place", async () => {
    const { read } = await livePage(
      normalizeDatabase({ ...createDatabase("calendar", LABELS), rows: [] }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /pages:database.toolbar.new/ }),
    );
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    fireEvent.change(input, { target: { value: "Today's entry" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText("Today's entry")).toBeTruthy());
    const data = read();
    const date = data.properties.find((p) => p.type === "date");
    const row = data.rows[0];
    expect(row && date ? rowValue(row, date) : null).toBe(localDay(new Date()));
  });
});

describe("calendar rows without a date", () => {
  it("lists them from the header and opens one", async () => {
    const base = createDatabase("calendar", LABELS);
    const title = base.properties[0]?.id ?? "";
    await livePage(
      normalizeDatabase({
        ...base,
        rows: [{ ...newRow(1), id: "a", cells: { [title]: "No date yet" } }],
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /pages:database.calendar.undated/,
      }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "No date yet" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toBeTruthy();
  });
});

describe("editing a row", () => {
  it("opens a card and changes a property in the row dialog", async () => {
    const base = createDatabase("kanban", LABELS);
    const title = base.properties[0]?.id ?? "";
    const data = normalizeDatabase({
      ...base,
      rows: [{ ...newRow(1), cells: { [title]: "Card" } }],
    });
    const { read } = await livePage(data);
    fireEvent.click(await screen.findByText("Card"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "pages:database.cell.editNamed",
      }),
    );
    fireEvent.click(await screen.findByRole("option", { name: /Doing/ }));
    const status = read().properties[1];
    await waitFor(() => {
      const row = read().rows[0];
      const doing = status?.options.find((o) => o.name === "Doing")?.id;
      expect(row && status ? rowValue(row, status) : null).toBe(doing);
    });
  });

  it("has a visible rename button on each card that names it in place", async () => {
    const base = createDatabase("kanban", LABELS);
    const title = base.properties[0]?.id ?? "";
    const { read } = await livePage(
      normalizeDatabase({
        ...base,
        rows: [
          { ...newRow(1), id: "a", cells: { [title]: "One" } },
          { ...newRow(2), id: "b", cells: { [title]: "Two" } },
        ],
      }),
    );
    const renames = await screen.findAllByRole("button", {
      name: "pages:database.row.rename",
    });
    expect(renames).toHaveLength(2);
    fireEvent.click(renames[0] as HTMLElement);
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    expect(document.activeElement).toBe(input);
    expect((input as HTMLInputElement).value).toBe("One");
    fireEvent.change(input, { target: { value: "One renamed" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(titleOf(read(), "a")).toBe("One renamed"));
  });

  it("renames a card on double-click and opens it on a single click", async () => {
    const base = createDatabase("kanban", LABELS);
    const title = base.properties[0]?.id ?? "";
    const { read } = await livePage(
      normalizeDatabase({
        ...base,
        rows: [{ ...newRow(1), id: "a", cells: { [title]: "Card" } }],
      }),
    );
    const card = (await screen.findByText("Card")).closest(
      "button",
    ) as HTMLElement;
    fireEvent.click(card, { detail: 1 });
    fireEvent.click(card, { detail: 2 });
    fireEvent.doubleClick(card, { detail: 2 });
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    fireEvent.change(input, { target: { value: "Renamed" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(titleOf(read(), "a")).toBe("Renamed"));
    // The double-click didn't also open the details.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(await screen.findByText("Renamed"), { detail: 1 });
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("names a row in its dialog through a labelled box, empty values say so", async () => {
    const base = createDatabase("kanban", LABELS);
    const { read } = await livePage(
      normalizeDatabase({ ...base, rows: [{ ...newRow(1), id: "a" }] }),
    );
    fireEvent.click(await screen.findByText("pages:database.row.untitled"));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect((name as HTMLInputElement).placeholder).toBe(
      "pages:database.row.namePlaceholder",
    );
    expect(within(dialog).getByText("pages:database.cell.empty")).toBeTruthy();
    fireEvent.change(name, { target: { value: "From the dialog" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(titleOf(read(), "a")).toBe("From the dialog"));
  });
});

describe("undo and redo", () => {
  it("steps back and forward through database edits with the page", async () => {
    const { editor, read } = await livePage(kanbanData());
    // Past the capture window, so the insert and the edit below are
    // separate undo steps.
    await new Promise((resolve) => setTimeout(resolve, 600));
    const [add] = await screen.findAllByRole("button", {
      name: "pages:database.kanban.addCard",
    });
    fireEvent.click(add as HTMLElement);
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    fireEvent.change(input, { target: { value: "Undo me" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(read().rows).toHaveLength(1));

    act(() => {
      editor.commands.undo();
    });
    await waitFor(() => expect(read().rows).toHaveLength(0));
    act(() => {
      editor.commands.redo();
    });
    await waitFor(() => expect(read().rows).toHaveLength(1));
    expect(titleOf(read(), read().rows[0]?.id ?? "")).toBe("Undo me");
  });

  it("answers Ctrl+Z on the block's own buttons", async () => {
    const { read } = await livePage(kanbanData());
    await new Promise((resolve) => setTimeout(resolve, 600));
    const [add] = await screen.findAllByRole("button", {
      name: "pages:database.kanban.addCard",
    });
    fireEvent.click(add as HTMLElement);
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(read().rows).toHaveLength(1));
    const [button] = screen.getAllByRole("button", {
      name: "pages:database.kanban.addCard",
    });
    fireEvent.keyDown(button as HTMLElement, { key: "z", ctrlKey: true });
    await waitFor(() => expect(read().rows).toHaveLength(0));
  });

  it("keeps focus in the block when an undo removes the focused card", async () => {
    const { read } = await livePage(kanbanData());
    await new Promise((resolve) => setTimeout(resolve, 600));
    const [add] = await screen.findAllByRole("button", {
      name: "pages:database.kanban.addCard",
    });
    fireEvent.click(add as HTMLElement);
    const input = await screen.findByRole("textbox", {
      name: "pages:database.row.nameLabel",
    });
    fireEvent.change(input, { target: { value: "Gone" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(read().rows).toHaveLength(1));
    const card = await screen.findByText("Gone");
    const cardButton = card.closest("button") as HTMLElement;
    cardButton.focus();
    const block = document.querySelector(".margaya-db") as HTMLElement;
    // The insert and its name land in one step: one undo removes the card.
    fireEvent.keyDown(cardButton, { key: "z", ctrlKey: true });
    await waitFor(() => expect(read().rows).toHaveLength(0));
    await waitFor(() => expect(document.activeElement).toBe(block));
    fireEvent.keyDown(block, { key: "z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(read().rows).toHaveLength(1));
  });
});

describe("multi-day calendar entries", () => {
  it("draws an entry from its start to its end date as one bar", async () => {
    const base = createDatabase("calendar", LABELS);
    const start = base.views[0]?.dateProperty ?? "";
    const end = newProperty("date", "End", 9, "enddate");
    const title = base.properties[0]?.id ?? "";
    const today = localDay(new Date());
    const [year = 2026, month = 1] = today.split("-").map(Number);
    const first = `${year}-${String(month).padStart(2, "0")}-10`;
    const last = `${year}-${String(month).padStart(2, "0")}-12`;
    const data = normalizeDatabase({
      ...base,
      properties: [...base.properties, end],
      rows: [
        {
          ...newRow(1),
          cells: { [title]: "Trip", [start]: first, enddate: last },
        },
      ],
      views: [{ ...base.views[0], endDateProperty: "enddate" }],
    });
    await livePage(data);
    const bar = (await screen.findByText("Trip")).closest(
      ".margaya-db-span",
    ) as HTMLElement;
    const [from, to] = bar.style.gridColumn.split("/").map(Number);
    expect((to ?? 0) - (from ?? 0)).toBeGreaterThanOrEqual(1);
    // Resize handles at both ends, since the view has an end date.
    expect(bar.querySelectorAll(".margaya-db-span-handle")).not.toHaveLength(0);
  });
});

describe("turn into database", () => {
  it("turns a list into a database, one row per item", async () => {
    const editor = await mount({
      content: {
        type: "doc",
        content: [
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Write" }],
                  },
                ],
              },
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Ship" }],
                  },
                ],
              },
            ],
          },
          { type: "paragraph", content: [{ type: "text", text: "After" }] },
        ],
      },
    });
    expect(canTurnBlockIntoDatabase(editor, 1)).toBe(true);
    const paragraphPos = editor.state.doc.child(0).nodeSize + 1;
    expect(canTurnBlockIntoDatabase(editor, paragraphPos)).toBe(false);
    act(() => {
      expect(turnBlockIntoDatabase(editor, 1, t)).toBe(true);
    });
    const node = editor.state.doc.child(0);
    expect(node.type.name).toBe("pageDatabase");
    const data = node.attrs.data as DatabaseData;
    expect(data.rows.map((row) => titleOf(data, row.id))).toEqual([
      "Write",
      "Ship",
    ]);
    expect(editor.state.doc.child(1).textContent).toBe("After");
  });
});
