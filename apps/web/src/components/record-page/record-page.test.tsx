import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FileText, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import { itemKeys } from "@/hooks/queries/item/use-items";
import { recordKeys } from "@/hooks/queries/record-file/record-keys";
import { handleRecordUserMessage } from "@/lib/record-files/realtime";
import { fitWithin } from "@/lib/record-files/thumbnail";
import { changedFieldValues, listValue, RecordFields } from "./record-fields";
import { recordFilePatch } from "./record-file-details-dialog";
import { RecordFiles } from "./record-files";
import { RecordPageShell, RecordPrimaryAction } from "./record-page-shell";
import { addTags, RecordTags } from "./record-tags";

const m = vi.hoisted(() => ({
  files: {
    data: undefined as unknown,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  },
  fields: { data: undefined as unknown, isLoading: false, isError: false },
  tags: { data: undefined as unknown, isLoading: false, isError: false },
  open: vi.fn(),
  upload: vi.fn(),
  setTags: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/components/common/layout", () => {
  const Layout = ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  );
  Layout.TopBar = ({
    title,
    actions,
  }: {
    title?: ReactNode;
    actions?: ReactNode;
  }) => (
    <header>
      <span>{title}</span>
      {actions}
    </header>
  );
  return { default: Layout };
});
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
  }: {
    children?: ReactNode;
    className?: string;
  }) => (
    <a href="#files" className={className}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/file-preview/file-preview-dialog", () => ({
  useFilePreview: () => ({ open: m.open, dialog: null }),
}));
vi.mock("@/hooks/queries/workspace/use-workspace-roles", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/record-file/use-record-services", () => ({
  useRecordFiles: () => m.files,
  useRecordFieldValues: () => m.fields,
  useRecordTags: () => m.tags,
  useRecordTagSuggestions: () => ({ data: { tags: ["RoHS"] } }),
}));
vi.mock("@/hooks/mutations/record-file/use-record-service-mutations", () => ({
  useUploadRecordFile: () => ({ mutateAsync: vi.fn() }),
  useUpdateRecordFile: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteRecordFile: () => ({ mutate: vi.fn(), isPending: false }),
  useSetRecordFieldValues: () => ({ mutate: vi.fn(), isPending: false }),
  useSetRecordTags: () => ({ mutate: m.setTags, isPending: false }),
}));
vi.mock("@/lib/upload-files", () => ({
  uploadFilesWithProgress: (options: unknown) => m.upload(options),
}));

const file = (over: Partial<RecordFile> = {}): RecordFile =>
  ({
    id: "f1",
    recordType: "item",
    recordId: "it1",
    fileName: "bracket.step",
    mimeType: "application/octet-stream",
    size: 2048,
    kind: "file",
    url: "http://localhost:3000/api/workspace/w1/record-files/f1",
    role: "model",
    revisionLabel: null,
    released: false,
    releasedAt: null,
    readRoles: [],
    writeRoles: [],
    canEdit: true,
    createdBy: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as RecordFile;

const ref = { workspaceId: "w1", recordType: "item", recordId: "it1" };

function withClient(node: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {node}
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  m.files = {
    data: undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  };
  m.fields = { data: undefined, isLoading: false, isError: false };
  m.tags = { data: undefined, isLoading: false, isError: false };
  m.open.mockReset();
  m.upload.mockReset();
  m.setTags.mockReset();
});
afterEach(cleanup);

describe("RecordPageShell", () => {
  const tabs = [
    { value: "overview", label: "Overview", icon: FileText },
    { value: "files", label: "Files" },
  ];

  it("shows the header, the one primary action and the properties first", () => {
    const onTabChange = vi.fn();
    const { container } = render(
      <RecordPageShell
        title="Bracket"
        number="IT-00042"
        place="Items"
        status={<span>Released</span>}
        primaryAction={<RecordPrimaryAction icon={Pencil} label="Edit" />}
        moreActions={[{ id: "dup", label: "Duplicate", icon: FileText }]}
        tabs={tabs}
        tab="overview"
        onTabChange={onTabChange}
        properties={<div>Properties panel</div>}
      >
        <div>Overview content</div>
      </RecordPageShell>,
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Bracket",
    );
    expect(screen.getByText("IT-00042")).toBeTruthy();
    expect(screen.getByText("Released")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "common:actions.moreActions" }),
    ).toBeTruthy();
    // Phones read the properties before the content (lg: reorders them).
    const text = container.textContent ?? "";
    expect(text.indexOf("Properties panel")).toBeLessThan(
      text.indexOf("Overview content"),
    );
    expect(
      screen.getByRole("complementary", { name: "records:page.properties" }),
    ).toBeTruthy();
  });

  it("turns to the Files tab for a file held over the page in the desktop app", () => {
    vi.useFakeTimers();
    const onTabChange = vi.fn();
    const page = (key: string) => (
      <RecordPageShell
        key={key}
        title="Bracket"
        place="Items"
        tabs={tabs}
        tab="overview"
        onTabChange={onTabChange}
      >
        <div>Overview content</div>
      </RecordPageShell>
    );
    const hold = (types: string[]) => {
      fireEvent.dragOver(screen.getByText("Overview content"), {
        dataTransfer: { types },
      });
      vi.advanceTimersByTime(1000);
    };
    try {
      const { rerender } = render(page("browser"));
      hold(["Files"]);
      expect(onTabChange).not.toHaveBeenCalled();

      Object.defineProperty(window, "__MARGAYA_DESKTOP__", {
        configurable: true,
        value: { platform: "windows" },
      });
      rerender(page("desktop"));
      // Text and cards are not files; a drag that leaves in time is over.
      hold(["text/plain"]);
      const target = screen.getByText("Overview content");
      fireEvent.dragOver(target, { dataTransfer: { types: ["Files"] } });
      fireEvent.dragLeave(target, { relatedTarget: document.body });
      vi.advanceTimersByTime(1000);
      expect(onTabChange).not.toHaveBeenCalled();
      hold(["Files"]);
      expect(onTabChange).toHaveBeenCalledExactlyOnceWith("files");
    } finally {
      Reflect.deleteProperty(window, "__MARGAYA_DESKTOP__");
      vi.useRealTimers();
    }
  });

  it("adds no second left panel beside the app sidebar", () => {
    render(
      <RecordPageShell
        title="Bracket"
        place="Items"
        tabs={tabs}
        tab="overview"
        onTabChange={vi.fn()}
        properties={<div>Properties panel</div>}
      >
        <div>Overview content</div>
      </RecordPageShell>,
    );
    // Only the page's own section tabs.
    expect(screen.getAllByRole("navigation")).toHaveLength(1);
    expect(screen.getAllByRole("complementary")).toHaveLength(1);
  });
});

describe("RecordFiles", () => {
  it("shows a skeleton while loading", () => {
    m.files = { ...m.files, isLoading: true };
    withClient(<RecordFiles {...ref} canEdit />);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("invites an upload when empty and editable", () => {
    m.files = {
      ...m.files,
      data: {
        files: [],
        canEdit: true,
        maxFiles: 200,
        maxBytes: 50 * 1024 * 1024,
        maxModelBytes: 200 * 1024 * 1024,
      },
    };
    withClient(<RecordFiles {...ref} canEdit />);
    expect(screen.getByText("recordFiles:empty.title")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "recordFiles:upload" }),
    ).toHaveLength(2);
    fireEvent.change(screen.getByTestId("record-files-input"), {
      target: {
        files: [new File(["x"], "a.pdf", { type: "application/pdf" })],
      },
    });
    expect(m.upload).toHaveBeenCalledTimes(1);
  });

  it("offers no upload when the API says the record is not editable", () => {
    m.files = {
      ...m.files,
      data: {
        files: [],
        canEdit: false,
        maxFiles: 200,
        maxBytes: 1,
        maxModelBytes: 1,
      },
    };
    withClient(<RecordFiles {...ref} canEdit />);
    expect(
      screen.queryByRole("button", { name: "recordFiles:upload" }),
    ).toBeNull();
    expect(screen.getByText("recordFiles:empty.description")).toBeTruthy();
  });

  it("lists files without thumbnails and previews with a thumbnail hook", () => {
    m.files = {
      ...m.files,
      data: {
        files: [
          file(),
          file({
            id: "f2",
            fileName: "drawing.pdf",
            mimeType: "application/pdf",
            role: "drawing",
            released: true,
            revisionLabel: "B",
          }),
          file({
            id: "t1",
            fileName: "thumbnail.png",
            mimeType: "image/png",
            kind: "thumbnail",
          }),
        ],
        canEdit: true,
        maxFiles: 200,
        maxBytes: 1,
        maxModelBytes: 1,
      },
    };
    const onThumbnailSet = vi.fn();
    withClient(
      <RecordFiles {...ref} canEdit onThumbnailSet={onThumbnailSet} />,
    );
    const list = screen.getByTestId("record-files-list");
    expect(list.querySelectorAll("li")).toHaveLength(2);
    expect(screen.queryByText("thumbnail.png")).toBeNull();
    expect(screen.getByText("recordFiles:row.released")).toBeTruthy();
    expect(
      screen.getByText('recordFiles:row.revision {"label":"B"}'),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: 'common:filePreview.previewFile {"name":"bracket.step"}',
      }),
    );
    expect(m.open).toHaveBeenCalledTimes(1);
    const [previews, index, options] = m.open.mock.calls[0];
    expect(previews).toHaveLength(2);
    expect(index).toBe(0);
    expect(typeof options.onCaptureThumbnail).toBe("function");
  });

  it("previews without the thumbnail hook for readers", () => {
    m.files = {
      ...m.files,
      data: {
        files: [file()],
        canEdit: false,
        maxFiles: 200,
        maxBytes: 1,
        maxModelBytes: 1,
      },
    };
    withClient(<RecordFiles {...ref} canEdit onThumbnailSet={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: 'common:filePreview.previewFile {"name":"bracket.step"}',
      }),
    );
    expect(m.open.mock.calls[0][2]).toEqual({});
  });

  it("sends only what changed in the details", () => {
    const released = file({ released: true, readRoles: ["admin"] });
    expect(
      recordFilePatch(released, {
        role: "model",
        revisionLabel: "",
        released: false,
        readRoles: ["admin"],
        writeRoles: [],
      }),
    ).toEqual({ released: false });
    expect(
      recordFilePatch(file(), {
        role: "drawing",
        revisionLabel: " C ",
        released: false,
        readRoles: [],
        writeRoles: ["admin"],
      }),
    ).toEqual({ role: "drawing", revisionLabel: "C", writeRoles: ["admin"] });
  });
});

describe("RecordFields", () => {
  const field = (over: Record<string, unknown>) => ({
    id: "d1",
    recordType: "item",
    key: "k",
    name: "Field",
    type: "text",
    options: [],
    required: false,
    position: 0,
    active: true,
    value: null,
    ...over,
  });

  it("stays out of the way without fields", () => {
    m.fields = { ...m.fields, data: { fields: [], canEdit: true } };
    const { container } = render(<RecordFields {...ref} />);
    expect(container.textContent).toBe("");
  });

  it("shows values by type", () => {
    m.fields = {
      ...m.fields,
      data: {
        canEdit: false,
        fields: [
          field({ id: "a", name: "Finish", value: "Anodised" }),
          field({ id: "b", name: "RoHS", type: "boolean", value: "true" }),
          field({
            id: "c",
            name: "Sizes",
            type: "multi_select",
            options: ["S", "M"],
            value: '["S","M"]',
          }),
          field({ id: "d", name: "Notes", value: null }),
        ],
      },
    };
    render(<RecordFields {...ref} />);
    expect(screen.getByText("Anodised")).toBeTruthy();
    expect(screen.getByText("records:fields.yes")).toBeTruthy();
    expect(screen.getByText("S")).toBeTruthy();
    expect(screen.getByText("records:fields.empty")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "records:fields.edit" }),
    ).toBeNull();
  });

  it("keeps only changed values and reads lists", () => {
    const fields = [
      field({ id: "a", value: "x" }),
      field({ id: "b", value: null }),
      field({ id: "c", value: "keep" }),
    ] as never;
    expect(changedFieldValues(fields, { a: "", b: "new", c: "keep" })).toEqual({
      a: null,
      b: "new",
    });
    expect(listValue('["A","B"]')).toEqual(["A", "B"]);
    expect(listValue("{")).toEqual([]);
    expect(listValue(null)).toEqual([]);
  });
});

describe("RecordTags", () => {
  it("adds comma-separated tags once each, ignoring case", () => {
    expect(addTags(["RoHS"], "rohs, long lead ,  ,Prototype")).toEqual([
      "RoHS",
      "long lead",
      "Prototype",
    ]);
  });

  it("removes a tag by saving the rest", () => {
    m.tags = {
      ...m.tags,
      data: { tags: ["RoHS", "Prototype"], canEdit: true },
    };
    render(<RecordTags {...ref} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: 'records:tags.remove {"tag":"RoHS"}',
      }),
    );
    expect(m.setTags).toHaveBeenCalledWith(["Prototype"], expect.anything());
  });

  it("hides for readers when there are no tags", () => {
    m.tags = { ...m.tags, data: { tags: [], canEdit: false } };
    const { container } = render(<RecordTags {...ref} />);
    expect(container.textContent).toBe("");
  });
});

describe("record realtime hints", () => {
  it("refreshes the part that changed, its history and the library", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    handleRecordUserMessage(client, {
      type: "RECORD_CHANGED",
      workspaceId: "w1",
      recordType: "item",
      recordId: "it1",
      part: "files",
    });
    const keys = spy.mock.calls.map((call) => call[0]?.queryKey);
    expect(keys).toContainEqual(recordKeys.files("item", "it1"));
    expect(keys).toContainEqual(recordKeys.library("w1"));
    // An item's picture may come from the file that changed.
    expect(keys).toContainEqual(itemKeys.item("w1", "it1"));
    expect(keys).toContainEqual(itemKeys.lists("w1"));
    expect(keys).toHaveLength(5);
  });

  it("leaves the items alone when another record's file changes", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    handleRecordUserMessage(client, {
      type: "RECORD_CHANGED",
      workspaceId: "w1",
      recordType: "nonconformance",
      recordId: "n1",
      part: "files",
    });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("refreshes the record's tasks and open tasks' records on a link", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    handleRecordUserMessage(client, {
      type: "RECORD_CHANGED",
      workspaceId: "w1",
      recordType: "item",
      recordId: "it1",
      part: "tasks",
    });
    const keys = spy.mock.calls.map((call) => call[0]?.queryKey);
    expect(keys).toEqual([
      ["app-record", "record", "item", "it1", "tasks"],
      ["app-record", "task"],
      ["app-record", "record", "item", "it1", "history"],
    ]);
  });

  it("ignores hints without ids and other messages", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    handleRecordUserMessage(client, { type: "RECORD_CHANGED" });
    handleRecordUserMessage(client, { type: "SOMETHING_ELSE" });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("thumbnails", () => {
  it("fits a picture inside 300 px, keeping its shape", () => {
    expect(fitWithin(1200, 600)).toEqual({ width: 300, height: 150 });
    expect(fitWithin(100, 50)).toEqual({ width: 100, height: 50 });
    expect(fitWithin(0, 10)).toEqual({ width: 300, height: 300 });
  });
});
