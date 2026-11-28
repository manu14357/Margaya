import {
  createDatabase,
  type DatabaseData,
  newProperty,
  newRow,
  normalizeDatabase,
  readDatabase,
  readDatabaseRowLink,
  rowValue,
  writeDatabase,
  writeDatabaseRowLink,
} from "@margaya/editor-schema";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

const linked = vi.hoisted(() => ({
  doc: null as unknown,
  canWrite: true,
}));

vi.mock("./use-linked-page-doc", () => ({
  useLinkedPageDoc: () => ({
    doc: linked.doc,
    synced: true,
    canWrite: linked.canWrite,
  }),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

vi.mock("@/hooks/use-mention-members", () => ({
  useMentionMembers: () => [],
}));

const { DatabaseRowProperties, rememberRowPage } = await import(
  "./database-row-properties"
);

afterEach(() => {
  cleanup();
  linked.canWrite = true;
});

const LABELS = {
  name: "Name",
  status: "Status",
  statusOptions: ["To do", "Doing", "Done"] as [string, string, string],
  date: "Date",
  view: "Table",
};

function sourceWith(pageId: string): { doc: Y.Doc; data: DatabaseData } {
  const base = createDatabase("table", LABELS);
  const notes = newProperty("text", "Notes", 5, "notes");
  const data = normalizeDatabase({
    ...base,
    title: "Roadmap",
    properties: [...base.properties, notes],
    rows: [
      { ...newRow(1), id: "row1", pageId, cells: { notes: "Hi" } },
      newRow(2),
    ],
  });
  const doc = new Y.Doc();
  writeDatabase(doc, "db1", data);
  return { doc, data };
}

const LINK = { sourcePageId: "src", databaseId: "db1", rowId: "row1" };

describe("row page properties", () => {
  it("shows the row's properties and saves an edit to the source page", async () => {
    const source = sourceWith("rowpage");
    linked.doc = source.doc;
    const own = new Y.Doc();
    writeDatabaseRowLink(own, LINK);
    render(
      <DatabaseRowProperties
        doc={own}
        pageId="rowpage"
        workspaceId="w1"
        projectId="p1"
        editable
      />,
    );
    expect(await screen.findByText("Roadmap")).toBeTruthy();
    expect(screen.getByText("Status")).toBeTruthy();
    // Status, then Notes.
    const [, notesButton] = screen.getAllByRole("button", {
      name: "pages:database.cell.editNamed",
    });
    fireEvent.click(notesButton as HTMLElement);
    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "Edited here" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      const data = readDatabase(source.doc, "db1") as DatabaseData;
      const row = data.rows.find((r) => r.id === "row1");
      const notes = data.properties.find((p) => p.id === "notes");
      expect(row && notes ? rowValue(row, notes) : null).toBe("Edited here");
    });
  });

  it("gives focus back to the field when its editor closes", async () => {
    const source = sourceWith("rowpage");
    linked.doc = source.doc;
    const own = new Y.Doc();
    writeDatabaseRowLink(own, LINK);
    render(
      <DatabaseRowProperties
        doc={own}
        pageId="rowpage"
        workspaceId="w1"
        projectId="p1"
        editable
      />,
    );
    await screen.findByText("Roadmap");
    const notesButton = () =>
      screen.getAllByRole("button", {
        name: "pages:database.cell.editNamed",
      })[1] as HTMLElement;
    fireEvent.click(notesButton());
    const input = await screen.findByRole("textbox");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(document.activeElement).toBe(notesButton()));
  });

  it("follows the source live", async () => {
    const source = sourceWith("rowpage");
    linked.doc = source.doc;
    const own = new Y.Doc();
    writeDatabaseRowLink(own, LINK);
    render(
      <DatabaseRowProperties
        doc={own}
        pageId="rowpage"
        workspaceId="w1"
        projectId="p1"
        editable
      />,
    );
    expect(await screen.findByText("Hi")).toBeTruthy();
    act(() => {
      const current = readDatabase(source.doc, "db1") as DatabaseData;
      writeDatabase(source.doc, "db1", {
        ...current,
        rows: current.rows.map((row) =>
          row.id === "row1" ? { ...row, cells: { notes: "Changed" } } : row,
        ),
      });
    });
    expect(await screen.findByText("Changed")).toBeTruthy();
    const row = readDatabase(source.doc, "db1")?.rows.find(
      (r) => r.id === "row1",
    );
    const notes = readDatabase(source.doc, "db1")?.properties.find(
      (p) => p.id === "notes",
    );
    expect(row && notes ? rowValue(row, notes) : null).toBe("Changed");
  });

  it("shows nothing when the source no longer lists this page", async () => {
    const source = sourceWith("another-page");
    linked.doc = source.doc;
    const own = new Y.Doc();
    writeDatabaseRowLink(own, LINK);
    const { container } = render(
      <DatabaseRowProperties
        doc={own}
        pageId="rowpage"
        workspaceId="w1"
        projectId="p1"
        editable
      />,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(container.textContent).toBe("");
  });

  it("records the row in the page from an open hint", async () => {
    const source = sourceWith("fresh");
    linked.doc = source.doc;
    const own = new Y.Doc();
    rememberRowPage("fresh", LINK);
    render(
      <DatabaseRowProperties
        doc={own}
        pageId="fresh"
        workspaceId="w1"
        projectId="p1"
        editable
      />,
    );
    await waitFor(() => expect(readDatabaseRowLink(own)).toEqual(LINK));
  });

  it("is read-only when the source page can't be edited", async () => {
    const source = sourceWith("rowpage");
    linked.doc = source.doc;
    linked.canWrite = false;
    const own = new Y.Doc();
    writeDatabaseRowLink(own, LINK);
    render(
      <DatabaseRowProperties
        doc={own}
        pageId="rowpage"
        workspaceId="w1"
        projectId="p1"
        editable
      />,
    );
    expect(await screen.findByText("Roadmap")).toBeTruthy();
    expect(
      screen.queryAllByRole("button", {
        name: "pages:database.cell.editNamed",
      }),
    ).toHaveLength(0);
  });

  it("renames the row with its page", async () => {
    const source = sourceWith("rowpage");
    linked.doc = source.doc;
    linked.canWrite = true;
    const own = new Y.Doc();
    writeDatabaseRowLink(own, LINK);
    const titleOfRow = () => {
      const data = readDatabase(source.doc, "db1") as DatabaseData;
      const row = data.rows.find((r) => r.id === "row1");
      const title = data.properties[0];
      return row && title ? rowValue(row, title) : null;
    };
    const props = {
      doc: own,
      pageId: "rowpage",
      workspaceId: "w1",
      projectId: "p1",
      editable: true,
    };
    const { rerender } = render(
      <DatabaseRowProperties {...props} title="Row one" />,
    );
    await waitFor(() => expect(titleOfRow()).toBe("Row one"));
    rerender(<DatabaseRowProperties {...props} title="Row one renamed" />);
    await waitFor(() => expect(titleOfRow()).toBe("Row one renamed"));
    // A rename made in the database meanwhile isn't set back while the
    // page's title hasn't changed.
    act(() => {
      const current = readDatabase(source.doc, "db1") as DatabaseData;
      const title = current.properties[0]?.id ?? "";
      writeDatabase(source.doc, "db1", {
        ...current,
        rows: current.rows.map((row) =>
          row.id === "row1"
            ? { ...row, cells: { ...row.cells, [title]: "From the table" } }
            : row,
        ),
      });
    });
    rerender(<DatabaseRowProperties {...props} title="Row one renamed" />);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(titleOfRow()).toBe("From the table");
  });
});
