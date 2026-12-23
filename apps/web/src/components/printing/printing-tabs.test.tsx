import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrintQueueTab } from "./print-queue-tab";
import { PrintersTab } from "./printers-tab";
import { printErrorKey } from "./printing-labels";

const { printers, jobs, settings, centers, appOn } = vi.hoisted(() => ({
  printers: vi.fn(),
  jobs: vi.fn(),
  settings: vi.fn(),
  centers: vi.fn(() => ({ data: undefined })),
  appOn: vi.fn((_key: string) => true),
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
  useWorkCenters: centers,
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: appOn }),
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canReadWorkCenters: () => true }),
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
  printOn: [],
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

describe("the printer form", () => {
  const openForm = () => {
    printers.mockReturnValue(loaded({ printers: [] }));
    settings.mockReturnValue(loaded({ allowedHosts: [] }));
    render(<PrintersTab workspaceId="w" canManage />);
    fireEvent.click(screen.getAllByText("printing:printers.add")[0]);
  };

  it("asks for work centers only while Maintenance is on", () => {
    appOn.mockImplementation((key: string) => key !== "maintenance");
    openForm();
    // The API refuses the list while the app is off: not asked, not shown.
    expect(centers).toHaveBeenCalledWith("w", {}, false);
    expect(screen.queryByText("printing:printers.workCenter")).toBeNull();
    expect(screen.getByText("printing:printers.site")).toBeTruthy();
  });

  it("offers the work centers when Maintenance is on", () => {
    appOn.mockImplementation(() => true);
    openForm();
    expect(centers).toHaveBeenCalledWith("w", {}, true);
    expect(screen.getByText("printing:printers.workCenter")).toBeTruthy();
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
