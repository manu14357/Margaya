import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageImportDialog } from "./page-import-dialog";

const m = vi.hoisted(() => ({
  start: vi.fn(),
  runs: new Map<string, unknown>(),
  invalidate: vi.fn(),
  navigate: vi.fn(),
  save: vi.fn(),
}));

// Interpolation values are appended so assertions can see them.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}));
vi.mock("@/lib/i18n", () => ({ i18n: { t: (key: string) => key } }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: m.invalidate }),
}));
vi.mock("@/hooks/mutations/import-run/use-start-page-import", () => ({
  useStartPageImport: () => ({ mutateAsync: m.start, isPending: false }),
}));
vi.mock("@/hooks/queries/import-run/use-import-run", () => ({
  useImportRun: (id: string | null) => ({
    data: id ? m.runs.get(id) : undefined,
  }),
}));
vi.mock("@/lib/import-run/report-file", () => ({
  saveImportReport: m.save,
}));

const project = { id: "p-1", workspaceId: "w-1" };

function run(over: Record<string, unknown>) {
  return {
    id: "r",
    workspaceId: "w-1",
    projectId: "p-1",
    kind: "pages",
    dryRun: true,
    status: "completed",
    source: "Home.md",
    done: 2,
    total: 2,
    error: null,
    createdAt: "2026-12-03T10:00:00.000Z",
    completedAt: "2026-12-03T10:00:01.000Z",
    report: {
      total: 3,
      created: 2,
      updated: 0,
      skipped: 1,
      failed: 0,
      details: { pageLinks: 1, images: 0 },
      warnings: [
        { message: "Pictures on other websites stay links", count: 2 },
      ],
      unmatchedPeople: [],
      items: [
        {
          ref: "../out.md",
          name: "out.md",
          outcome: "skipped",
          reason: "Paths that leave the archive aren't imported",
        },
        { ref: "Home.md", name: "Home", outcome: "created" },
      ],
      itemsTruncated: false,
      mapping: null,
    },
    ...over,
  };
}

function pick(files: File[]) {
  fireEvent.change(screen.getByTestId("page-import-files"), {
    target: { files },
  });
}

function open() {
  return render(
    <PageImportDialog open onOpenChange={vi.fn()} project={project} />,
  );
}

describe("PageImportDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.runs.clear();
  });
  afterEach(cleanup);

  it("checks the files first, then imports and shows the report", async () => {
    m.runs.set("check", run({ id: "check" }));
    m.start.mockResolvedValueOnce({ id: "check" });
    const view = open();
    pick([new File(["# Home"], "Home.md")]);

    await waitFor(() =>
      expect(
        screen.getByText(
          'settings:tasksImportExport.pages.willCreate {"count":2}',
        ),
      ).toBeTruthy(),
    );
    expect(m.start).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "p-1",
        dryRun: true,
        fileName: "Home.md",
      }),
    );
    expect(
      screen.getByText('settings:tasksImportExport.runs.willSkip {"count":1}'),
    ).toBeTruthy();
    expect(screen.getByText(/Paths that leave the archive/)).toBeTruthy();
    expect(
      screen.getByText(/Pictures on other websites stay links/),
    ).toBeTruthy();
    // A check offers no report file: nothing was imported.
    expect(
      screen.queryByText("settings:tasksImportExport.runs.downloadReport"),
    ).toBeNull();

    m.runs.set("real", run({ id: "real", dryRun: false, status: "running" }));
    m.start.mockResolvedValueOnce({ id: "real" });
    fireEvent.click(
      screen.getByText(
        'settings:tasksImportExport.pages.importAction {"count":2}',
      ),
    );
    await waitFor(() =>
      expect(
        screen.getByText("settings:tasksImportExport.pages.importing"),
      ).toBeTruthy(),
    );
    expect(m.start).toHaveBeenLastCalledWith(
      expect.objectContaining({ dryRun: false, fileName: "Home.md" }),
    );
    expect(
      screen.getByText("settings:tasksImportExport.runs.background"),
    ).toBeTruthy();

    m.runs.set("real", run({ id: "real", dryRun: false }));
    view.rerender(
      <PageImportDialog open onOpenChange={vi.fn()} project={project} />,
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          'settings:tasksImportExport.pages.created {"count":2}',
        ),
      ).toBeTruthy(),
    );
    expect(m.invalidate).toHaveBeenCalledWith({ queryKey: ["pages", "p-1"] });
    fireEvent.click(
      screen.getByText("settings:tasksImportExport.runs.downloadReport"),
    );
    expect(m.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: "real" }),
    );
  });

  it("explains files it can't take without calling the server", async () => {
    open();
    pick([new File(["png"], "logo.png")]);
    await waitFor(() =>
      expect(
        screen.getByText("settings:tasksImportExport.pages.errorNoPages"),
      ).toBeTruthy(),
    );
    expect(m.start).not.toHaveBeenCalled();
  });

  it("shows why the server refused the upload", async () => {
    m.start.mockRejectedValueOnce(
      new Error("Too many imports are running. Try again in a moment."),
    );
    open();
    pick([new File(["# A"], "a.md")]);
    await waitFor(() =>
      expect(screen.getByText(/Too many imports are running/)).toBeTruthy(),
    );
  });

  it("shows a failed check and lets the user go back", async () => {
    m.runs.set(
      "check",
      run({
        id: "check",
        status: "failed",
        error: "This file isn't a zip archive",
        report: null,
      }),
    );
    m.start.mockResolvedValueOnce({ id: "check" });
    open();
    pick([new File(["zip"], "broken.zip")]);
    await waitFor(() =>
      expect(screen.getByText("This file isn't a zip archive")).toBeTruthy(),
    );
    expect(
      screen.queryByText(/settings:tasksImportExport.pages.importAction/),
    ).toBeNull();
    fireEvent.click(screen.getByText("settings:tasksImportExport.csv.back"));
    expect(
      screen.getByText("settings:tasksImportExport.pages.dropHint"),
    ).toBeTruthy();
  });

  it("offers nothing to import when the check finds no pages", async () => {
    m.runs.set(
      "check",
      run({
        id: "check",
        report: { ...(run({}).report as object), created: 0 },
      }),
    );
    m.start.mockResolvedValueOnce({ id: "check" });
    open();
    pick([new File(["zip"], "empty.zip")]);
    const action = await screen.findByText(
      'settings:tasksImportExport.pages.importAction {"count":0}',
    );
    expect((action.closest("button") as HTMLButtonElement).disabled).toBe(true);
  });
});
