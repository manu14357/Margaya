import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Machine,
  MachineHistory,
  MachineTime,
} from "@/fetchers/maintenance/machines";
import { HttpError } from "@/lib/http-error";
import { MachineSection } from "./machine-section";
import { MachinesTab } from "./machines-tab";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: ["maintenance", "production"] as string[],
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  copy: vi.fn(),
  listWorkCenters: vi.fn(),
  api: {
    listMachines: vi.fn(),
    getMachineHistory: vi.fn(),
    createMachine: vi.fn(),
    updateMachine: vi.fn(),
    replaceMachineKey: vi.fn(),
    deleteMachine: vi.fn(),
    listMachineTime: vi.fn(),
    listMachineTimeOperations: vi.fn(),
    assignMachineTime: vi.fn(),
    dismissMachineTime: vi.fn(),
    reopenMachineTime: vi.fn(),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params = {},
  }: {
    children?: ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a href={to.replace(/\$(\w+)/g, (_, key) => params[key] ?? "")}>
      {children}
    </a>
  ),
}));
vi.mock("react-i18next", () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key;
  return {
    useTranslation: () => ({
      t,
      i18n: { language: "en-US", resolvedLanguage: "en-US" },
    }),
    initReactI18next: { type: "3rdParty", init: vi.fn() },
  };
});
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy({}, { get: (_, key: string) => () => m.can[key] ?? false }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/lib/copy-to-clipboard", () => ({ copyToClipboard: m.copy }));
vi.mock("@/fetchers/maintenance/machines", () => m.api);
vi.mock("@/fetchers/maintenance/maintenance", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listWorkCenters: m.listWorkCenters,
}));

const KEY = "mgm_the-whole-secret";
const T = (key: string) => `maintenance:machines.${key}`;

const machine = (over: Partial<Machine> = {}): Machine => ({
  id: "s1",
  name: "Saw controller",
  workCenter: { id: "wc1", name: "Saw", active: true, siteName: null },
  active: true,
  state: "running",
  since: "2026-12-10T08:00:00.000Z",
  lastSignalAt: "2026-12-10T09:00:00.000Z",
  offlineAfterMinutes: 15,
  attributeTime: true,
  requestAfterMinutes: null,
  keyPrefix: "mgm_abc",
  problem: null,
  createdAt: "2026-12-01T08:00:00.000Z",
  ...over,
});

const time = (over: Partial<MachineTime> = {}): MachineTime => ({
  id: "t1",
  workCenter: { id: "wc1", name: "Saw" },
  startedAt: "2026-12-10T08:00:00.000Z",
  endedAt: "2026-12-10T08:45:00.000Z",
  status: "open",
  operation: null,
  note: null,
  decidedBy: null,
  decidedAt: null,
  ...over,
});

const list = (items: Machine[], openTime = 0) =>
  m.api.listMachines.mockResolvedValue({
    items,
    openTime,
    requestsPossible: false,
  });

function show(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return client;
}

const tab = (adding = false, onAddingChange = vi.fn()) => (
  <MachinesTab
    workspaceId="ws"
    adding={adding}
    onAddingChange={onAddingChange}
  />
);

async function choose(name: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: /common\.actionsFor/ }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

beforeEach(() => {
  vi.clearAllMocks();
  m.can = {
    canManageMachineSignals: true,
    canReportWorkOrders: true,
    canReadWorkCenters: true,
  };
  m.apps = ["maintenance", "production"];
  m.copy.mockResolvedValue(true);
  m.listWorkCenters.mockResolvedValue({ items: [], total: 0 });
  list([machine()]);
});
afterEach(cleanup);

describe("MachinesTab", () => {
  it("shows what each machine says, with a link to its work center", async () => {
    list([
      machine(),
      machine({
        id: "s2",
        workCenter: {
          id: "wc2",
          name: "Laser",
          active: true,
          siteName: "Hall",
        },
        state: "down",
        problem: { kind: "clock_ahead", at: "2026-12-10T09:00:00.000Z" },
      }),
      machine({
        id: "s3",
        workCenter: { id: "wc3", name: "Press", active: true, siteName: null },
        active: false,
        lastSignalAt: null,
      }),
    ]);
    show(tab());
    expect(await screen.findByRole("link", { name: "Saw" })).toHaveAttribute(
      "href",
      "/dashboard/workspace/ws/maintenance/work-centers/wc1",
    );
    expect(screen.getByText(T("state.running"))).toBeInTheDocument();
    expect(screen.getByText(T("state.down"))).toBeInTheDocument();
    expect(screen.getByText(T("problem.clockAhead"))).toBeInTheDocument();
    expect(screen.getByText(T("turnedOff"))).toBeInTheDocument();
    expect(screen.getByText(T("noSignal"))).toBeInTheDocument();
  });

  it("gives a reader the states and nothing to change", async () => {
    m.can = { canReadWorkCenters: true };
    show(tab());
    await screen.findByRole("link", { name: "Saw" });
    expect(screen.queryByRole("button")).toBeNull();
    expect(m.api.listMachineTime).not.toHaveBeenCalled();
  });

  it("offers the first machine, and says when loading failed", async () => {
    list([]);
    const onAddingChange = vi.fn();
    show(tab(false, onAddingChange));
    fireEvent.click(await screen.findByRole("button", { name: T("add") }));
    expect(onAddingChange).toHaveBeenCalledWith(true);
    cleanup();
    m.api.listMachines.mockRejectedValue(new HttpError(500, "no"));
    show(tab());
    expect(
      await screen.findByText("maintenance:common.errorTitle"),
    ).toBeInTheDocument();
  });

  it("shows a new key once: copied first, then gone, and never in a cache", async () => {
    m.copy.mockResolvedValue(true);
    m.api.replaceMachineKey.mockResolvedValue({ source: machine(), key: KEY });
    const client = show(tab());
    await choose(T("key.replace"));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: T("key.replace"),
      }),
    );
    const field = await screen.findByLabelText(T("key.label"));
    expect(field).toHaveValue(KEY);
    // The example people paste elsewhere holds no real key.
    expect(screen.getByText(/curl -X POST/).textContent).not.toContain(KEY);
    const done = screen.getByRole("button", { name: T("key.copyFirst") });
    expect(done).toBeDisabled();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByLabelText(T("key.label"))).toBeInTheDocument();

    fireEvent.click(
      screen.getAllByRole("button", { name: T("key.copy") })[0] as HTMLElement,
    );
    fireEvent.click(await screen.findByRole("button", { name: T("key.done") }));
    await waitFor(() =>
      expect(screen.queryByLabelText(T("key.label"))).toBeNull(),
    );
    expect(m.copy).toHaveBeenCalledWith(KEY);
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map(({ state }) => state.data),
      ),
    ).not.toContain(KEY);
  });

  it("adds a machine at a work center that has none yet", async () => {
    m.listWorkCenters.mockResolvedValue({
      items: [
        { id: "wc1", name: "Saw" },
        { id: "wc2", name: "Laser" },
      ],
      total: 2,
    });
    m.api.createMachine.mockResolvedValue({ source: machine(), key: KEY });
    show(tab(true));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(T("form.name")), {
      target: { value: " Laser PLC " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: T("add") }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      T("form.pickWorkCenter"),
    );
    expect(m.api.createMachine).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("combobox"));
    const options = await screen.findAllByRole("option");
    expect(options.map(({ textContent }) => textContent)).not.toContain("Saw");
    const laser = screen.getByRole("option", { name: "Laser" });
    fireEvent.pointerDown(laser);
    fireEvent.mouseMove(laser);
    fireEvent.click(laser);
    await waitFor(() =>
      expect(within(dialog).getByRole("combobox")).toHaveTextContent("Laser"),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: T("add") }));
    await waitFor(() =>
      expect(m.api.createMachine).toHaveBeenCalledWith("ws", {
        workCenterId: "wc2",
        name: "Laser PLC",
        offlineAfterMinutes: 15,
        attributeTime: false,
        requestAfterMinutes: null,
      }),
    );
  });

  it("says why a setting can't be used", async () => {
    m.apps = ["maintenance"];
    show(tab(true));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(T("form.needsProduction")),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(T("form.needsProject")),
    ).toBeInTheDocument();
    for (const control of within(dialog).getAllByRole("switch")) {
      expect(control).toHaveAttribute("data-disabled");
    }
  });

  it("turns a machine off after asking, and on without", async () => {
    m.api.updateMachine.mockResolvedValue(machine());
    show(tab());
    await choose(T("turnOff"));
    expect(m.api.updateMachine).not.toHaveBeenCalled();
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: T("turnOff"),
      }),
    );
    await waitFor(() =>
      expect(m.api.updateMachine).toHaveBeenCalledWith("ws", "s1", {
        active: false,
      }),
    );
    cleanup();
    list([machine({ active: false })]);
    show(tab());
    await choose(T("turnOn"));
    await waitFor(() =>
      expect(m.api.updateMachine).toHaveBeenLastCalledWith("ws", "s1", {
        active: true,
      }),
    );
  });
});

describe("MachineTimeReview", () => {
  const review = async () => {
    list([machine()], 1);
    show(tab());
    fireEvent.click(
      await screen.findByRole("button", { name: /time\.titleCount/ }),
    );
  };

  it("gives running time to an operation, and shows a refusal", async () => {
    m.api.listMachineTime.mockResolvedValue({ items: [time()], total: 1 });
    m.api.listMachineTimeOperations.mockResolvedValue({
      operations: [
        {
          id: "op1",
          name: "Cut",
          status: "in_progress",
          order: { id: "o1", number: "WO-1" },
          item: { number: "P-1", name: "Plate" },
          workCenterName: "Saw",
          workedThen: true,
        },
      ],
    });
    m.api.assignMachineTime.mockRejectedValueOnce(
      new HttpError(
        409,
        JSON.stringify({
          code: "POSTING_PREFLIGHT",
          problems: [{ code: "machine_time_overlaps" }],
        }),
      ),
    );
    await review();
    fireEvent.click(
      await screen.findByRole("button", { name: T("time.assign") }),
    );
    const dialog = await screen.findByRole("dialog");
    const option = await within(dialog).findByRole("button", {
      name: /WO-1 · Cut/,
    });
    expect(option).toHaveTextContent(T("time.workedThen"));
    fireEvent.click(option);
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    m.api.assignMachineTime.mockResolvedValue({ id: "t1", status: "assigned" });
    fireEvent.click(option);
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.api.assignMachineTime).toHaveBeenLastCalledWith("ws", "t1", "op1");
  });

  it("dismisses only with a reason", async () => {
    m.api.listMachineTime.mockResolvedValue({ items: [time()], total: 1 });
    m.api.dismissMachineTime.mockResolvedValue({});
    await review();
    fireEvent.click(
      await screen.findByRole("button", { name: T("time.dismiss") }),
    );
    const dialog = await screen.findByRole("dialog");
    const send = within(dialog).getByRole("button", {
      name: T("time.dismiss"),
    });
    expect(send).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(T("time.reason")), {
      target: { value: " Warm-up " },
    });
    fireEvent.click(send);
    await waitFor(() =>
      expect(m.api.dismissMachineTime).toHaveBeenCalledWith(
        "ws",
        "t1",
        "Warm-up",
      ),
    );
  });

  it("leaves booking to people who may report work", async () => {
    m.can = { canManageMachineSignals: true };
    m.api.listMachineTime.mockResolvedValue({ items: [time()], total: 1 });
    await review();
    await screen.findByRole("button", { name: T("time.dismiss") });
    expect(screen.queryByRole("button", { name: T("time.assign") })).toBeNull();
  });
});

describe("MachineSection", () => {
  const none = { running: 0, idle: 0, down: 0, offline: 0 };
  const history = (over: Partial<MachineHistory> = {}): MachineHistory => ({
    timezone: "UTC",
    machine: machine({ state: "down" }),
    days: [
      {
        date: "2026-12-10",
        startsAt: "2026-12-10T00:00:00.000Z",
        endsAt: "2026-12-11T00:00:00.000Z",
        segments: [
          {
            state: "running",
            from: "2026-12-10T06:00:00.000Z",
            to: "2026-12-10T12:00:00.000Z",
          },
        ],
        minutes: { ...none, running: 360 },
      },
      {
        date: "2026-12-11",
        startsAt: "2026-12-11T00:00:00.000Z",
        endsAt: "2026-12-12T00:00:00.000Z",
        segments: [],
        minutes: none,
      },
    ],
    summary: {
      minutes: { ...none, running: 360, down: 40 },
      stops: 2,
      longestStopMinutes: 30,
      runningPercent: 90,
    },
    stops: [
      { startedAt: "2026-12-10T12:00:00.000Z", endedAt: null, note: "E-42" },
    ],
    ...over,
  });

  it("draws each day to scale and says it in words", async () => {
    m.api.getMachineHistory.mockResolvedValue(history());
    show(<MachineSection workspaceId="ws" workCenterId="wc1" />);
    const days = await screen.findAllByRole("img");
    expect(days).toHaveLength(2);
    expect(days[0]?.getAttribute("aria-label")).toContain(T("state.running"));
    expect(days[1]?.getAttribute("aria-label")).toContain(T("history.noData"));
    expect(days[0]?.firstElementChild).toHaveStyle({
      left: "25%",
      width: "25%",
    });
    expect(screen.getByText("90%")).toBeInTheDocument();
    expect(screen.getByText("E-42")).toBeInTheDocument();
    expect(screen.getByText(T("history.stillDown"))).toBeInTheDocument();
  });

  it("is not there without a machine, and waits for a first signal", async () => {
    m.api.getMachineHistory.mockResolvedValue(history({ machine: null }));
    const client = show(<MachineSection workspaceId="ws" workCenterId="wc1" />);
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await waitFor(() => expect(screen.queryByText(T("section"))).toBeNull());
    cleanup();
    m.api.getMachineHistory.mockResolvedValue(
      history({ machine: machine({ lastSignalAt: null }) }),
    );
    show(<MachineSection workspaceId="ws" workCenterId="wc1" />);
    expect(await screen.findByText(T("history.waiting"))).toBeInTheDocument();
  });
});
