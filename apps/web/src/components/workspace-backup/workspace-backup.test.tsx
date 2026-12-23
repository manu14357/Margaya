import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackupList } from "./backup-list";
import { OpenRestoredWorkspace, RestoreReportView } from "./restore-panel";

const m = vi.hoisted(() => ({
  items: [] as Array<Record<string, unknown>>,
  remove: vi.fn(),
  download: vi.fn(),
  setActive: vi.fn(),
  notify: vi.fn(),
  navigate: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    organization: { setActive: m.setActive },
    $store: { notify: m.notify },
  },
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: m.error },
}));
vi.mock("@tanstack/react-router", async (load) => ({
  ...(await load<typeof import("@tanstack/react-router")>()),
  useNavigate: () => m.navigate,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && "count" in options ? `${key}:${options.count}` : key,
    i18n: { resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/hooks/queries/workspace-backup/use-workspace-backups", () => ({
  useWorkspaceBackups: () => ({
    data: { items: m.items },
    isLoading: false,
    isError: false,
  }),
  workspaceBackupQueryKeys: { backups: (id: string) => ["b", id] },
}));
vi.mock("@/hooks/mutations/task-export/use-delete-task-export", () => ({
  useDeleteTaskExport: () => ({ mutate: m.remove, isPending: false }),
}));
vi.mock("@/hooks/mutations/task-export/use-download-task-export", () => ({
  useDownloadTaskExport: () => ({ mutate: m.download }),
}));
vi.mock("@/hooks/use-current-minute", () => ({
  useCurrentMinute: () => new Date("2026-12-09T12:00:00Z"),
}));

const backup = {
  id: "e1",
  kind: "backup",
  status: "completed",
  includeFiles: true,
  fileName: "margaya-backup.zip",
  sizeBytes: 2048,
  missingFileCount: 0,
  error: null,
  createdAt: "2026-12-09T10:00:00Z",
  expiresAt: "2026-12-16T10:00:00Z",
};

beforeEach(() => {
  m.items = [];
  m.remove.mockReset();
});
afterEach(cleanup);

describe("BackupList", () => {
  it("shows the empty state", () => {
    render(<BackupList workspaceId="w1" />);
    expect(screen.getByText("workspaceBackup:list.empty")).toBeTruthy();
  });

  it("lists a backup and asks before deleting it", async () => {
    m.items = [backup];
    render(<BackupList workspaceId="w1" />);
    expect(screen.getByText("margaya-backup.zip")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("settings:table.actionsFor"));
    fireEvent.click(await screen.findByText("workspaceBackup:list.delete"));
    expect(m.remove).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByText("common:actions.delete"));
    expect(m.remove).toHaveBeenCalledWith("e1", expect.anything());
  });
});

describe("RestoreReportView", () => {
  it("says what a restore brings over and what must be set up again", () => {
    render(
      <RestoreReportView
        report={
          {
            dryRun: true,
            backup: {
              workspaceName: "Plant",
              createdAt: "2026-12-09T10:00:00Z",
              version: 1,
              includeFiles: false,
            },
            tables: [],
            rows: { total: 12, restored: 0, skipped: 2 },
            skipped: {
              missingParent: 2,
              missingPerson: 0,
              missingFile: 0,
              badValue: 0,
              rejected: 0,
            },
            files: { total: 0, restored: 0, missing: 0 },
            people: { total: 3, joined: 1, notJoined: 2 },
            attributedToYou: 0,
            clearedReferences: 0,
            disabledRules: 1,
            unknownTables: [],
            skippedEntries: 0,
            workspaceId: null,
          } as never
        }
      />,
    );
    expect(screen.getByText("Plant")).toBeTruthy();
    expect(screen.getByText("workspaceBackup:report.noFiles")).toBeTruthy();
    expect(screen.getByText("workspaceBackup:report.skipped:2")).toBeTruthy();
    expect(
      screen.getByText("workspaceBackup:report.disabledRules:1"),
    ).toBeTruthy();
    expect(screen.getByText("workspaceBackup:report.setUpAgain")).toBeTruthy();
    expect(screen.getByText(/report\.inviteOthers/)).toBeTruthy();
  });
});

describe("OpenRestoredWorkspace", () => {
  it("makes the new workspace active and reloads the list before opening it", async () => {
    m.setActive.mockResolvedValue({ error: null });
    render(<OpenRestoredWorkspace workspaceId="w2" />);
    fireEvent.click(screen.getByText("workspaceBackup:restore.open"));
    await waitFor(() => expect(m.navigate).toHaveBeenCalled());
    expect(m.setActive).toHaveBeenCalledWith({ organizationId: "w2" });
    expect(m.notify).toHaveBeenCalledWith("$listOrg");
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId",
      params: { workspaceId: "w2" },
    });
  });

  it("stays and says so when the workspace can't be opened", async () => {
    m.navigate.mockReset();
    m.setActive.mockResolvedValue({ error: { message: "no" } });
    render(<OpenRestoredWorkspace workspaceId="w2" />);
    fireEvent.click(screen.getByText("workspaceBackup:restore.open"));
    await waitFor(() =>
      expect(m.error).toHaveBeenCalledWith("workspaceBackup:toast.openError"),
    );
    expect(m.navigate).not.toHaveBeenCalled();
  });
});
