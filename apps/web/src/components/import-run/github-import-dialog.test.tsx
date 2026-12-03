import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GithubImportDialog } from "./github-import-dialog";

const m = vi.hoisted(() => ({
  start: vi.fn(),
  runs: new Map<string, unknown>(),
  integration: null as unknown,
}));

// Interpolation values are appended so assertions can see them.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}));
vi.mock("@/lib/i18n", () => ({ i18n: { t: (key: string) => key } }));
vi.mock("@/hooks/mutations/import-run/use-start-github-import", () => ({
  useStartGithubImport: () => ({ mutateAsync: m.start, isPending: false }),
}));
vi.mock(
  "@/hooks/queries/github-integration/use-get-github-integration",
  () => ({
    default: () => ({ data: m.integration }),
  }),
);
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
    { slug: "done", name: "Done", group: "completed" },
    { slug: "inbox", name: "Inbox", group: "triage" },
  ],
};

const TOKEN = "ghp_exampleTokenForTheDialogTest";
const K = "settings:tasksImportExport.github";

function run(over: Record<string, unknown>) {
  return {
    id: "r",
    workspaceId: "w-1",
    projectId: "p-1",
    kind: "github",
    dryRun: true,
    status: "completed",
    source: "studio-north/website",
    done: 3,
    total: 3,
    error: null,
    createdAt: "2026-12-03T10:00:00.000Z",
    completedAt: "2026-12-03T10:00:01.000Z",
    report: {
      total: 4,
      created: 3,
      updated: 0,
      skipped: 1,
      failed: 0,
      details: { comments: 12, pullRequestsSkipped: 2 },
      warnings: [],
      unmatchedPeople: ["@stranger"],
      items: [
        {
          ref: "#4",
          name: "Made here",
          outcome: "skipped",
          reason: "Imported before",
        },
      ],
      itemsTruncated: false,
      mapping: {
        statuses: [
          {
            name: "Open",
            category: "open",
            count: 2,
            suggestedStatus: "to-do",
          },
          {
            name: "Closed",
            category: "closed",
            count: 1,
            suggestedStatus: "done",
          },
        ],
        priorities: [],
        available: {
          update: true,
          comments: true,
          cycles: true,
          modules: false,
        },
      },
    },
    ...over,
  };
}

function open() {
  return render(
    <GithubImportDialog open onOpenChange={vi.fn()} project={project} />,
  );
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

const checkButton = () =>
  screen.getByRole("button", { name: `${K}.check` }) as HTMLButtonElement;

describe("GithubImportDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.runs.clear();
    m.integration = null;
  });
  afterEach(cleanup);

  it("asks for a repository and a token when nothing is connected", () => {
    open();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(checkButton().disabled).toBe(true);

    fill(`${K}.repository`, "not a repository");
    fill(`${K}.token`, TOKEN);
    expect(screen.getByText(`${K}.repositoryInvalid`)).toBeTruthy();
    expect(checkButton().disabled).toBe(true);

    fill(`${K}.repository`, "studio-north/website");
    expect(screen.queryByText(`${K}.repositoryInvalid`)).toBeNull();
    expect(checkButton().disabled).toBe(false);
    // The token is typed into a password field and never shown.
    expect((screen.getByLabelText(`${K}.token`) as HTMLInputElement).type).toBe(
      "password",
    );
  });

  it("checks first, lets the columns be chosen, then imports", async () => {
    m.runs.set("check", run({ id: "check" }));
    m.start.mockResolvedValueOnce({ id: "check" });
    const view = open();
    fill(`${K}.repository`, " studio-north/website ");
    fill(`${K}.token`, TOKEN);
    fireEvent.click(checkButton());

    await waitFor(() =>
      expect(
        screen.getByText(
          'settings:tasksImportExport.runs.tasks.willCreate {"count":3}',
        ),
      ).toBeTruthy(),
    );
    expect(m.start).toHaveBeenCalledWith({
      projectId: "p-1",
      token: TOKEN,
      repository: "studio-north/website",
      dryRun: true,
      options: {
        state: "all",
        mode: "skip",
        importComments: true,
        milestonesAsCycles: true,
      },
    });
    expect(
      screen.getByText(
        'settings:tasksImportExport.runs.details.pullRequestsSkipped {"count":2}',
      ),
    ).toBeTruthy();
    expect(screen.getByText("@stranger")).toBeTruthy();
    expect(screen.getByText(`${K}.statusesTitle`)).toBeTruthy();
    expect(screen.getByText(`${K}.states.open`)).toBeTruthy();
    expect(screen.getByText(`${K}.states.closed`)).toBeTruthy();
    // The token is nowhere on the page once it was typed.
    expect(document.body.textContent).not.toContain(TOKEN);

    m.runs.set("real", run({ id: "real", dryRun: false, status: "running" }));
    m.start.mockResolvedValueOnce({ id: "real" });
    fireEvent.click(screen.getByText(`${K}.importAction {"count":3}`));
    await waitFor(() =>
      expect(screen.getByText(`${K}.importing`)).toBeTruthy(),
    );
    expect(m.start).toHaveBeenLastCalledWith(
      expect.objectContaining({
        token: TOKEN,
        repository: "studio-north/website",
        dryRun: false,
        options: expect.objectContaining({ mode: "skip", statusMap: {} }),
      }),
    );

    m.runs.set("real", run({ id: "real", dryRun: false }));
    view.rerender(
      <GithubImportDialog open onOpenChange={vi.fn()} project={project} />,
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          'settings:tasksImportExport.jira.result.created {"count":3}',
        ),
      ).toBeTruthy(),
    );
    expect(
      screen.getByText("settings:tasksImportExport.runs.downloadReport"),
    ).toBeTruthy();
  });

  it("offers the connected repository and sends no token for it", async () => {
    m.integration = {
      repositoryOwner: "studio-north",
      repositoryName: "website",
      requiresVerification: false,
    };
    m.runs.set("check", run({ id: "check" }));
    m.start.mockResolvedValueOnce({ id: "check" });
    open();
    await waitFor(() =>
      expect(
        screen.getByText(
          `${K}.connected {"repository":"studio-north/website"}`,
        ),
      ).toBeTruthy(),
    );
    expect(screen.queryByLabelText(`${K}.token`)).toBeNull();
    expect(checkButton().disabled).toBe(false);
    fireEvent.click(checkButton());
    await waitFor(() => expect(m.start).toHaveBeenCalled());
    const sent = m.start.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent).not.toHaveProperty("token");
    expect(sent).not.toHaveProperty("repository");
    expect(sent).toMatchObject({ projectId: "p-1", dryRun: true });
  });

  it("does not offer a connection that must be verified again", () => {
    m.integration = {
      repositoryOwner: "studio-north",
      repositoryName: "website",
      requiresVerification: true,
    };
    open();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByLabelText(`${K}.token`)).toBeTruthy();
  });

  it("shows why the server refused, and keeps the form", async () => {
    m.start.mockRejectedValueOnce(
      new Error("GitHub didn't accept this access. Check the token."),
    );
    open();
    fill(`${K}.repository`, "studio-north/website");
    fill(`${K}.token`, TOKEN);
    fireEvent.click(checkButton());
    await waitFor(() =>
      expect(screen.getByText(/GitHub didn't accept this access/)).toBeTruthy(),
    );
    expect(
      (screen.getByLabelText(`${K}.repository`) as HTMLInputElement).value,
    ).toBe("studio-north/website");
  });

  it("says so when everything was imported before", async () => {
    const base = run({ id: "check" });
    m.runs.set("check", {
      ...base,
      report: { ...base.report, created: 0, skipped: 4, total: 4 },
    });
    m.start.mockResolvedValueOnce({ id: "check" });
    open();
    fill(`${K}.repository`, "studio-north/website");
    fill(`${K}.token`, TOKEN);
    fireEvent.click(checkButton());
    await waitFor(() => expect(screen.getByText(`${K}.nothing`)).toBeTruthy());
    expect(screen.queryByText(`${K}.statusesTitle`)).toBeNull();
    expect(
      (
        screen
          .getByText(`${K}.importAction {"count":0}`)
          .closest("button") as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("shows a failed check with its reason and a way back", async () => {
    m.runs.set(
      "check",
      run({
        id: "check",
        status: "failed",
        error:
          "GitHub's request limit for this access is used up until 10:45 UTC.",
        report: null,
      }),
    );
    m.start.mockResolvedValueOnce({ id: "check" });
    open();
    fill(`${K}.repository`, "studio-north/website");
    fill(`${K}.token`, TOKEN);
    fireEvent.click(checkButton());
    await waitFor(() =>
      expect(screen.getByText(/used up until 10:45 UTC/)).toBeTruthy(),
    );
    expect(screen.queryByText(/importAction/)).toBeNull();
    fireEvent.click(screen.getByText("settings:tasksImportExport.csv.back"));
    expect(screen.getByLabelText(`${K}.token`)).toBeTruthy();
  });
});
