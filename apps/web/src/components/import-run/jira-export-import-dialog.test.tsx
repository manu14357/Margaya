import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  JiraExportImportDialog,
  MAX_JIRA_EXPORT_BYTES,
} from "./jira-export-import-dialog";

const m = vi.hoisted(() => ({
  start: vi.fn(),
  runs: new Map<string, unknown>(),
}));

// Interpolation values are appended so assertions can see them.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}));
vi.mock("@/lib/i18n", () => ({ i18n: { t: (key: string) => key } }));
vi.mock("@/hooks/mutations/import-run/use-start-jira-export-import", () => ({
  useStartJiraExportImport: () => ({ mutateAsync: m.start, isPending: false }),
}));
vi.mock("@/hooks/queries/import-run/use-import-run", () => ({
  useImportRun: (id: string | null) => ({
    data: id ? m.runs.get(id) : undefined,
  }),
}));
vi.mock("@/lib/import-run/report-file", () => ({ saveImportReport: vi.fn() }));

const project = {
  id: "p-1",
  columns: [
    { slug: "to-do", name: "To Do", group: "unstarted" },
    { slug: "in-review", name: "In Review", group: "started" },
    { slug: "done", name: "Done", group: "completed" },
    { slug: "inbox", name: "Inbox", group: "triage" },
  ],
};

const K = "settings:tasksImportExport.jiraExport";
const J = "settings:tasksImportExport.jira";
const G = "settings:tasksImportExport.github";

function run(over: Record<string, unknown>, available = {}) {
  return {
    id: "r",
    workspaceId: "w-1",
    projectId: "p-1",
    kind: "jira",
    dryRun: true,
    status: "completed",
    source: "issues.json",
    done: 3,
    total: 3,
    error: null,
    createdAt: "2026-12-03T10:00:00.000Z",
    completedAt: "2026-12-03T10:00:01.000Z",
    report: {
      total: 3,
      created: 2,
      updated: 0,
      skipped: 0,
      failed: 1,
      details: { comments: 4, history: 7, attachments: 2, relations: 1 },
      warnings: [],
      unmatchedPeople: ["Sam Outside"],
      items: [
        {
          ref: "OPS-3",
          name: "OPS-3",
          outcome: "failed",
          reason: "It has no title",
        },
      ],
      itemsTruncated: false,
      mapping: {
        statuses: [
          {
            name: "Awaiting QA",
            category: "In Progress",
            count: 2,
            suggestedStatus: "in-review",
          },
        ],
        priorities: [
          { name: "Blocker", count: 1, suggestedPriority: "urgent" },
        ],
        available: {
          update: true,
          comments: true,
          cycles: false,
          modules: false,
          ...available,
        },
      },
    },
    ...over,
  };
}

function open() {
  return render(
    <JiraExportImportDialog open onOpenChange={vi.fn()} project={project} />,
  );
}

function pick(file: File) {
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error("no file input");
  fireEvent.change(input, { target: { files: [file] } });
}

const jsonFile = () =>
  new File(['{"issues":[]}'], "issues.json", { type: "application/json" });

const checkButton = () =>
  screen.getByRole("button", { name: `${G}.check` }) as HTMLButtonElement;

describe("JiraExportImportDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.runs.clear();
  });
  afterEach(cleanup);

  it("waits for a JSON or XML file of an accepted size", () => {
    open();
    expect(checkButton().disabled).toBe(true);

    pick(new File(["a,b"], "issues.csv", { type: "text/csv" }));
    expect(screen.getByText(`${K}.errorType`)).toBeTruthy();
    expect(checkButton().disabled).toBe(true);

    const large = new File(["{}"], "large.xml");
    Object.defineProperty(large, "size", { value: MAX_JIRA_EXPORT_BYTES + 1 });
    pick(large);
    expect(screen.getByText(`${K}.errorTooLarge {"max":30}`)).toBeTruthy();
    expect(checkButton().disabled).toBe(true);

    pick(jsonFile());
    expect(screen.queryByText(`${K}.errorType`)).toBeNull();
    expect(screen.getByText("issues.json")).toBeTruthy();
    expect(checkButton().disabled).toBe(false);
  });

  it("checks first, offers the mapping, then imports with the choices", async () => {
    m.runs.set("check", run({ id: "check" }));
    m.start.mockResolvedValueOnce({ id: "check" });
    const view = open();
    const file = jsonFile();
    pick(file);
    // History can be left out before the check.
    fireEvent.click(screen.getByLabelText(`${K}.history`));
    fireEvent.click(checkButton());

    await waitFor(() =>
      expect(
        screen.getByText(
          'settings:tasksImportExport.runs.tasks.willCreate {"count":2}',
        ),
      ).toBeTruthy(),
    );
    expect(m.start).toHaveBeenCalledWith({
      projectId: "p-1",
      file,
      fileName: "issues.json",
      dryRun: true,
      options: {
        mode: "skip",
        issueTypeAsLabel: true,
        importComments: true,
        importHistory: false,
      },
    });
    expect(
      screen.getByText(
        'settings:tasksImportExport.runs.details.history {"count":7}',
      ),
    ).toBeTruthy();
    expect(screen.getByText("Sam Outside")).toBeTruthy();
    expect(screen.getByText(`${J}.statusesTitle`)).toBeTruthy();
    expect(screen.getByText("Awaiting QA")).toBeTruthy();
    expect(
      screen.getByText(
        `${J}.statusMetaCategory {"count":2,"category":"In Progress"}`,
      ),
    ).toBeTruthy();
    expect(screen.getByText(`${J}.prioritiesTitle`)).toBeTruthy();
    expect(screen.getByText("Blocker")).toBeTruthy();
    // Cycles and modules are off: their switches are not offered.
    expect(screen.queryByLabelText(`${J}.sprintsAsCycles`)).toBeNull();
    expect(screen.queryByLabelText(`${J}.componentsAsModules`)).toBeNull();

    m.runs.set("real", run({ id: "real", dryRun: false, status: "running" }));
    m.start.mockResolvedValueOnce({ id: "real" });
    fireEvent.click(screen.getByText(`${J}.importAction {"count":2}`));
    await waitFor(() =>
      expect(screen.getByText(`${G}.importing`)).toBeTruthy(),
    );
    expect(m.start).toHaveBeenLastCalledWith({
      projectId: "p-1",
      file,
      fileName: "issues.json",
      dryRun: false,
      options: {
        mode: "skip",
        issueTypeAsLabel: true,
        importComments: true,
        importHistory: false,
        sprintsAsCycles: false,
        componentsAsModules: false,
        statusMap: {},
        priorityMap: {},
      },
    });

    m.runs.set("real", run({ id: "real", dryRun: false }));
    view.rerender(
      <JiraExportImportDialog open onOpenChange={vi.fn()} project={project} />,
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          'settings:tasksImportExport.jira.result.created {"count":2}',
        ),
      ).toBeTruthy(),
    );
    expect(
      screen.getByText("settings:tasksImportExport.runs.downloadReport"),
    ).toBeTruthy();
  });

  it("offers sprints and components where the project and the person allow", async () => {
    m.runs.set("check", run({ id: "check" }, { cycles: true, modules: true }));
    m.start.mockResolvedValueOnce({ id: "check" });
    open();
    pick(jsonFile());
    fireEvent.click(checkButton());
    await waitFor(() =>
      expect(screen.getByLabelText(`${J}.sprintsAsCycles`)).toBeTruthy(),
    );
    fireEvent.click(screen.getByLabelText(`${J}.sprintsAsCycles`));
    m.runs.set("real", run({ id: "real", dryRun: false, status: "running" }));
    m.start.mockResolvedValueOnce({ id: "real" });
    fireEvent.click(screen.getByText(`${J}.importAction {"count":2}`));
    await waitFor(() => expect(m.start).toHaveBeenCalledTimes(2));
    expect(m.start.mock.calls[1]?.[0]).toMatchObject({
      dryRun: false,
      options: { sprintsAsCycles: true, componentsAsModules: false },
    });
  });

  it("shows why a file was refused, and lets another be checked", async () => {
    m.runs.set(
      "check",
      run({
        id: "check",
        status: "failed",
        error: "This XML file declares a document type, which is not accepted.",
        report: null,
      }),
    );
    m.start.mockResolvedValueOnce({ id: "check" });
    open();
    pick(new File(["<!DOCTYPE x>"], "bomb.xml", { type: "text/xml" }));
    fireEvent.click(checkButton());
    await waitFor(() =>
      expect(screen.getByText(/declares a document type/)).toBeTruthy(),
    );
    expect(screen.queryByText(/importAction/)).toBeNull();
    fireEvent.click(screen.getByText("settings:tasksImportExport.csv.back"));
    expect(checkButton()).toBeTruthy();
  });

  it("shows why the server refused to start, and keeps the file", async () => {
    m.start.mockRejectedValueOnce(
      new Error("You already have an import running."),
    );
    open();
    pick(jsonFile());
    fireEvent.click(checkButton());
    await waitFor(() =>
      expect(screen.getByText(/already have an import running/)).toBeTruthy(),
    );
    expect(screen.getByText("issues.json")).toBeTruthy();
    expect(checkButton().disabled).toBe(false);
  });
});
