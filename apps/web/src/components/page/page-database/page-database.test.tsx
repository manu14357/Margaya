import {
  createDatabase,
  DATABASES_FIELD,
  type DatabaseData,
  newRow,
  normalizeDatabase,
  readDatabase,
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
import { databaseSlashCommands } from "./database-slash-commands";
import { PageDatabaseBlock } from "./page-database-extension";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
}));

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
}));

const createPage = vi.fn();
vi.mock("@/hooks/mutations/page/use-create-page", () => ({
  useCreatePage: () => ({ mutate: createPage }),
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

afterEach(() => {
  cleanup();
  navigate.mockReset();
  createPage.mockReset();
});

const t = ((key: string) => key) as unknown as TFunction;

const LABELS = {
  name: "Name",
  status: "Status",
  statusOptions: ["To do", "Doing", "Done"] as [string, string, string],
  date: "Date",
  view: "Table",
};

function sample(): DatabaseData {
  const data = createDatabase("table", LABELS, {
    now: new Date("2026-01-01T00:00:00Z"),
  });
  const title = data.properties[0]?.id ?? "";
  return normalizeDatabase({
    ...data,
    title: "Plan",
    rows: [1, 2, 3].map((position, index) => ({
      ...newRow(position, { now: new Date("2026-01-01T00:00:00Z") }),
      cells: index === 0 ? { [title]: "First" } : {},
    })),
  });
}

function Harness({
  content,
  doc,
  editable = true,
  publicView = false,
  onEditor,
}: {
  content?: JSONContent;
  doc?: Y.Doc;
  editable?: boolean;
  publicView?: boolean;
  onEditor: (editor: Editor) => void;
}) {
  const editor = useEditor({
    editable,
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
        publicView,
      }),
    ],
    ...(content ? { content } : {}),
  });
  useEffect(() => {
    if (editor) onEditor(editor);
  }, [editor, onEditor]);
  return <EditorContent editor={editor} />;
}

async function mount(props: Omit<Parameters<typeof Harness>[0], "onEditor">) {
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

function documentWith(data: DatabaseData): JSONContent {
  return {
    type: "doc",
    content: [{ type: "pageDatabase", attrs: { id: "db1", data } }],
  };
}

function nodeData(editor: Editor): DatabaseData {
  let found: unknown = null;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "pageDatabase") found = node.attrs.data;
  });
  return found as DatabaseData;
}

describe("database block", () => {
  it("renders the table with its header, rows and footer", async () => {
    await mount({ content: documentWith(sample()) });
    const grid = await screen.findByRole("grid");
    expect(within(grid).getAllByRole("columnheader")).toHaveLength(2);
    expect(within(grid).getByText("First")).toBeTruthy();
    // Header row, three rows, the add-row line and the footer.
    expect(within(grid).getAllByRole("row")).toHaveLength(6);
    expect(screen.getByDisplayValue("Plan")).toBeTruthy();
  });

  it("edits a cell from the keyboard and moves down on Enter", async () => {
    const editor = await mount({ content: documentWith(sample()) });
    const grid = await screen.findByRole("grid");
    // Focusing the grid picks its first cell.
    act(() => grid.focus());
    fireEvent.keyDown(grid, { key: "x" });
    const input = within(grid).getByRole("textbox");
    fireEvent.change(input, { target: { value: "Edited" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      const data = nodeData(editor);
      const title = data.properties[0]?.id ?? "";
      expect(data.rows[0]?.cells[title]).toBe("Edited");
    });
    // The next row is active now.
    const active = grid.querySelector('[aria-selected="true"]');
    expect(active?.closest("tr")).toBe(grid.querySelectorAll("tbody tr")[1]);
  });

  it("adds a row from the table", async () => {
    const editor = await mount({ content: documentWith(sample()) });
    fireEvent.click(await screen.findByText("pages:database.row.add"));
    await waitFor(() => expect(nodeData(editor).rows).toHaveLength(4));
  });

  it("is read-only for viewers", async () => {
    await mount({ content: documentWith(sample()), editable: false });
    const grid = await screen.findByRole("grid");
    expect(screen.queryByText("pages:database.row.add")).toBeNull();
    expect(screen.queryByText("pages:database.toolbar.filter")).toBeNull();
    expect(screen.queryByDisplayValue("Plan")).toBeNull();
    expect(screen.getByText("Plan")).toBeTruthy();
    expect(within(grid).getAllByRole("columnheader")).toHaveLength(2);
    expect(
      within(grid).queryAllByRole("button", {
        name: /pages:database.property.menu/,
      }),
    ).toHaveLength(0);
  });

  it("shows a kanban view grouped by its status", async () => {
    const data = createDatabase("kanban", LABELS);
    await mount({ content: documentWith(data) });
    const columns = await screen.findAllByRole("region", { name: /./ });
    // The block itself is a region; the four columns are sections.
    expect(screen.getByText("To do")).toBeTruthy();
    expect(screen.getByText("Doing")).toBeTruthy();
    expect(screen.getByText("Done")).toBeTruthy();
    expect(columns.length).toBeGreaterThan(0);
  });

  it("shows a calendar view with a month grid", async () => {
    const data = createDatabase("calendar", LABELS);
    await mount({ content: documentWith(data) });
    expect(
      await screen.findByText("pages:database.calendar.today"),
    ).toBeTruthy();
    expect(
      document.querySelectorAll(".margaya-db-day").length,
    ).toBeGreaterThanOrEqual(28);
  });

  it("draws a crowded week in part until asked for all of it", async () => {
    const data = createDatabase("calendar", LABELS);
    const date = data.properties.find((property) => property.type === "date");
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-15`;
    await mount({
      content: documentWith({
        ...data,
        rows: Array.from({ length: 30 }, (_, index) => ({
          id: `r${index}`,
          position: index + 1,
          createdAt: today.toISOString(),
          createdBy: null,
          pageId: null,
          cells: { [date?.id ?? ""]: day },
        })),
      }),
    });
    const bars = () => document.querySelectorAll(".margaya-db-span").length;
    const more = await screen.findByText("pages:database.calendar.more");
    expect(bars()).toBe(8);
    fireEvent.click(more);
    expect(bars()).toBe(30);
    fireEvent.click(screen.getByText("pages:database.calendar.fewer"));
    expect(bars()).toBe(8);
  });

  it("opens a row as a child page and links it", async () => {
    createPage.mockImplementation((_variables, { onSuccess }) =>
      onSuccess({ id: "pg_new" }),
    );
    const editor = await mount({ content: documentWith(sample()) });
    const [open] = await screen.findAllByRole("button", {
      name: "pages:database.row.openPage",
    });
    if (!open) throw new Error("no open button");
    fireEvent.click(open);
    expect(createPage).toHaveBeenCalledWith(
      { projectId: "p1", parentId: "page1", title: "First" },
      expect.anything(),
    );
    await waitFor(() =>
      expect(nodeData(editor).rows[0]?.pageId).toBe("pg_new"),
    );
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { workspaceId: "w1", projectId: "p1", pageId: "pg_new" },
      }),
    );
  });

  it("hides row pages on public pages", async () => {
    await mount({
      content: documentWith(sample()),
      editable: false,
      publicView: true,
    });
    await screen.findByRole("grid");
    expect(
      screen.queryAllByRole("button", { name: "pages:database.row.openPage" }),
    ).toHaveLength(0);
  });
});

describe("database block in a live page", () => {
  it("moves inserted data into the Yjs document and writes it to markdown", async () => {
    const doc = new Y.Doc();
    const editor = await mount({ doc });
    const [table] = databaseSlashCommands(t);
    act(() => {
      table?.run(editor, { from: 1, to: 1 });
    });
    await waitFor(() => {
      let id = "";
      editor.state.doc.descendants((node) => {
        if (node.type.name === "pageDatabase") {
          id = String(node.attrs.id);
          expect(node.attrs.data).toBeNull();
        }
      });
      expect(id).not.toBe("");
      expect(readDatabase(doc, id)?.properties[0]?.name).toBe(
        "pages:database.defaults.name",
      );
    });
    expect(doc.getMap(DATABASES_FIELD).size).toBe(1);
    expect(editor.getMarkdown()).toContain(
      "| pages:database.defaults.name | pages:database.defaults.status |",
    );
    await screen.findByRole("grid");
  });

  it("gives a duplicated block its own copy of the data", async () => {
    const doc = new Y.Doc();
    const editor = await mount({ doc });
    act(() => {
      editor.commands.setContent(documentWith(sample()));
    });
    await waitFor(() => expect(doc.getMap(DATABASES_FIELD).size).toBe(1));
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: "pageDatabase",
        attrs: { id: "db1", data: null },
      });
    });
    await waitFor(() => expect(doc.getMap(DATABASES_FIELD).size).toBe(2));
    const ids: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "pageDatabase") ids.push(String(node.attrs.id));
    });
    expect(new Set(ids).size).toBe(2);
    expect(readDatabase(doc, ids[1] ?? "")?.title).toBe("Plan");
  });
});
