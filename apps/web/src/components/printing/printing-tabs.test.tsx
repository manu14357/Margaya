import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrintQueueTab } from "./print-queue-tab";
import { PrintersTab } from "./printers-tab";
import { printErrorKey } from "./printing-labels";

const { printers, jobs, settings } = vi.hoisted(() => ({
  printers: vi.fn(),
  jobs: vi.fn(),
  settings: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "me" } } }) },
}));
vi.mock("@/hooks/queries/printing/use-printing", () => ({
  usePrinters: printers,
  usePrintJobs: jobs,
  usePrintingSettings: settings,
}));
vi.mock("@/hooks/mutations/printing/use-printing-mutations", () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useDeletePrinter: mutation,
    useRetryPrintJob: mutation,
    useSavePrinter: mutation,
    useSavePrintingSettings: mutation,
    useTestPrinter: mutation,
  };
});
vi.mock("@/hooks/queries/maintenance/use-maintenance", () => ({
  useWorkCenters: () => ({ data: undefined }),
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canReadWorkCenters: () => false }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const loaded = (data: unknown) => ({ data, isPending: false, isError: false });
const dock = {
  id: "p1",
  name: "Dock printer",
  dpi: 203,
  siteId: null,
  siteName: null,
  workCenterId: null,
  workCenterName: null,
  labelKinds: [],
  active: true,
  allowed: true,
};

describe("printers", () => {
  it("leaves addresses and the allow-list out for people who only print", () => {
    printers.mockReturnValue(
      loaded({ printers: [{ ...dock, host: null, port: null }] }),
    );
    render(<PrintersTab workspaceId="w" canManage={false} />);
    expect(screen.getByText("Dock printer")).toBeTruthy();
    expect(screen.queryByText(/null/)).toBeNull();
    expect(screen.queryByText("printing:allowList.title")).toBeNull();
    // Not even asked for: the API refuses it.
    expect(settings).not.toHaveBeenCalled();
  });

  it("shows both to those who manage printing", () => {
    printers.mockReturnValue(
      loaded({ printers: [{ ...dock, host: "10.0.0.25", port: 9100 }] }),
    );
    settings.mockReturnValue(loaded({ allowedHosts: ["10.0.0.25"] }));
    render(<PrintersTab workspaceId="w" canManage />);
    expect(screen.getByText(/10\.0\.0\.25:9100/)).toBeTruthy();
    expect(screen.getByText("printing:allowList.title")).toBeTruthy();
  });
});

describe("print queue", () => {
  it("says whose labels it lists", () => {
    jobs.mockReturnValue(loaded({ jobs: [] }));
    const { rerender } = render(
      <PrintQueueTab workspaceId="w" canManage={false} />,
    );
    expect(screen.getByText("printing:queue.ownDescription")).toBeTruthy();
    rerender(<PrintQueueTab workspaceId="w" canManage />);
    expect(screen.getByText("printing:queue.description")).toBeTruthy();
  });

  it("has one text for every network failure", () => {
    expect(printErrorKey("PRINTER_UNREACHABLE")).toBe(
      "printing:errors.PRINTER_UNREACHABLE",
    );
    expect(printErrorKey("ECONNREFUSED")).toBe("printing:errors.other");
  });
});
