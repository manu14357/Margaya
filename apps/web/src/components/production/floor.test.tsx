import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FloorCard, FloorOperation } from "@/fetchers/production/floor";
import { useOperationActions } from "@/hooks/mutations/production/use-floor-mutations";
import {
  floorKeys,
  useFloorOperation,
} from "@/hooks/queries/production/use-floor";
import { HttpError } from "@/lib/http-error";
import { FloorScan, MyWork } from "./floor-page";
import { useFloorPosting } from "./floor-ui";
import { OperationControls } from "./operation-controls";
import { OperationScreen } from "./operation-page";
import { dropPlace, QueueBoard, statusDrop } from "./queue-board";

// The floor as a person uses it: what a button sends, what is asked first,
// and what is said when there is no connection.

const m = vi.hoisted(() => ({
  navigate: vi.fn(),
  /** What the outbox answers: null lets the action go out directly. */
  queue: false,
  supervise: true,
  onDevice: false,
  online: true,
  lock: vi.fn(),
  changes: [] as { kind: string; payload: Record<string, unknown> }[],
  api: {
    getFloorQueue: vi.fn(),
    getMyWork: vi.fn(),
    getFloorWorkCenters: vi.fn(),
    scanFloorLabel: vi.fn(),
    getUnitTraveler: vi.fn(),
    getFloorOperation: vi.fn(),
    startOperation: vi.fn(),
    pauseOperation: vi.fn(),
    explainStop: vi.fn(),
    reportPieces: vi.fn(),
    reverseReport: vi.fn(),
    finishOperation: vi.fn(),
    reopenOperation: vi.fn(),
    answerOperationStep: vi.fn(),
    endShift: vi.fn(),
    dispatchOperation: vi.fn(),
    listOperationModels: vi.fn(),
  },
  clock: null as unknown,
  clockOut: vi.fn(),
}));

vi.mock("@/fetchers/production/floor", () => m.api);
vi.mock("@/lib/lock-shared-device", () => ({ lockSharedDevice: m.lock }));
vi.mock("@/lib/shared-device", async (actual) => ({
  ...(await actual<typeof import("@/lib/shared-device")>()),
  isSharedDeviceMode: () => m.onDevice,
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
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
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => {
  const useAuth = () => ({ user: { id: "u1", name: "Mia" } });
  return { useAuth, default: useAuth };
});
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({
    useGetActiveWorkspaceUsers: () => ({
      data: {
        members: [
          { userId: "u2", user: { name: "Ben" } },
          { userId: "u1", user: { name: "Mia" } },
        ],
      },
    }),
  }),
);
vi.mock("./instruction-player", () => ({
  OperationInstruction: ({ lotId }: { lotId?: string | null }) => (
    <p>instruction for {lotId ?? "no unit"}</p>
  ),
}));
vi.mock("./scan-issue", () => ({ ScanIssue: () => null }));
vi.mock("./operation-model", () => ({
  OperationModel: ({ files }: { files: { fileName: string }[] }) => (
    <p>model {files.map(({ fileName }) => fileName).join(",")}</p>
  ),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReportWorkOrders: () => true,
    canReadPrinting: () => false,
    canSuperviseWorkOrders: () => m.supervise,
    canInProject: () => true,
    canReadPeople: () => true,
  }),
}));
vi.mock("@/hooks/queries/people/use-attendance", () => ({
  useClock: () => ({ data: m.clock }),
}));
vi.mock("@/hooks/mutations/people/use-attendance-mutations", () => ({
  useClockMutation: () => ({ mutateAsync: m.clockOut, isPending: false }),
}));
vi.mock("@/lib/offline-tasks/runtime", () => ({
  useOfflineTasks: () => ({ items: [], enabled: true, online: m.online }),
  sendOrQueue: async ({
    change,
    direct,
  }: {
    change: { kind: string; payload: Record<string, unknown> };
    direct: () => Promise<unknown>;
  }) => {
    m.changes.push(change);
    return m.queue ? { queued: true } : { queued: false, data: await direct() };
  },
}));

const card = (id: string, values: Partial<FloorCard> = {}): FloorCard =>
  ({
    id,
    name: `Cut ${id}`,
    status: "ready",
    rework: false,
    workCenter: { id: "saw", name: "Saw" },
    workCenterText: null,
    process: null,
    inBatch: false,
    ranked: false,
    assignee: null,
    order: {
      id: "wo1",
      number: "WO-1",
      status: "released",
      priority: "normal",
      dueDate: null,
      late: false,
      customerName: null,
    },
    item: {
      id: "i1",
      number: "P-1",
      revision: "A",
      name: "Bracket",
      unit: "EA",
    },
    project: { id: "p1", name: "Line" },
    targetQuantity: "10.000000",
    goodQuantity: "0.000000",
    scrappedQuantity: "0.000000",
    plannedMinutes: 30,
    running: [],
    ...values,
  }) as FloorCard;

const operation = (values: Partial<FloorOperation> = {}): FloorOperation =>
  ({
    ...card("op1"),
    taskId: "t1",
    reworkedQuantity: "0",
    shortQuantity: "10.000000",
    itemDecimals: 0,
    itemTracking: "quantity",
    units: [],
    reasons: { scrap: [{ id: "r1", name: "Burr" }], rework: [], stop: [] },
    stop: null,
    stopReasonRequired: false,
    documents: [],
    startProblems: [],
    finishProblems: [],
    canReport: true,
    canOverride: false,
    finishedBy: null,
    shortReason: null,
    serverTime: new Date().toISOString(),
    ...values,
  }) as unknown as FloorOperation;

let client: QueryClient;
const withClient = (children: ReactNode) =>
  render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);

function Controls() {
  const { data } = useFloorOperation("w1", "op1");
  return data ? <Loaded operation={data} /> : null;
}
function Loaded({ operation: shown }: { operation: FloorOperation }) {
  return (
    <OperationControls
      workspaceId="w1"
      operation={shown}
      actions={useOperationActions("w1", shown)}
      posting={useFloorPosting("EA")}
      mayReopen={false}
    />
  );
}
async function open(values: Partial<FloorOperation> = {}) {
  m.api.getFloorOperation.mockResolvedValue(operation(values));
  withClient(<Controls />);
  await screen.findByText(/floor.progressSpoken/);
}
const press = (name: RegExp | string) =>
  fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  m.api.listOperationModels.mockResolvedValue({ files: [] });
  m.queue = false;
  m.supervise = true;
  m.onDevice = false;
  m.online = true;
  m.clock = null;
  m.changes = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(cleanup);

describe("the controls of an operation", () => {
  it("starts with one tap, with the time of the tap and a key", async () => {
    m.api.startOperation.mockResolvedValue({ timeEntryId: "e1" });
    await open();
    press("production:floor.start.labour");
    await waitFor(() => expect(m.api.startOperation).toHaveBeenCalled());
    const [place, input, key] = m.api.startOperation.mock.calls[0] ?? [];
    expect(place).toEqual({ workspaceId: "w1", operationId: "op1" });
    expect(input).toMatchObject({ kind: "labour" });
    expect(Date.parse(input.occurredAt)).toBeGreaterThan(0);
    expect(key).toEqual(expect.any(String));
  });

  it("says why work can't start, and still lets a timer stop", async () => {
    await open({
      status: "in_progress",
      running: [
        {
          id: "e1",
          kind: "labour",
          mine: true,
          user: { id: "u1", name: "Mia" },
          startedAt: new Date().toISOString(),
        },
      ] as unknown as FloorOperation["running"],
      startProblems: [
        {
          code: "work_center_down",
          severity: "block",
          message: "",
          values: { workCenter: "Saw" },
        },
      ] as unknown as FloorOperation["startProblems"],
    });
    expect(
      screen.getByText('production:floor.problems.down {"workCenter":"Saw"}'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "production:floor.start.setup" }),
    ).toBeDisabled();
    m.api.pauseOperation.mockResolvedValue({});
    press(/floor.start.pause/);
    await waitFor(() => expect(m.api.pauseOperation).toHaveBeenCalled());
  });

  it("asks about a known warning at the tap while there is no connection", async () => {
    m.api.startOperation.mockResolvedValue({ timeEntryId: "e1" });
    m.online = false;
    await open({
      startProblems: [
        { code: "skill_level", severity: "warn", message: "", values: {} },
      ],
    } as unknown as Partial<FloorOperation>);
    press("production:floor.start.labour");
    const dialog = await screen.findByRole("alertdialog");
    expect(m.api.startOperation).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getAllByRole("button").at(-1) as Element);
    await waitFor(() =>
      expect(m.api.startOperation.mock.calls[0]?.[1]).toMatchObject({
        kind: "labour",
        acknowledgedWarnings: ["skill_level"],
      }),
    );
  });

  // Workspaces that only warn let people go ahead.
  it.each([
    ["block", true],
    ["warn", false],
  ])(
    "takes reports before earlier work is done: %s",
    async (severity, stuck) => {
      await open({
        status: "waiting",
        startProblems: [
          {
            code: "operation_waiting",
            severity,
            message: "",
            values: { before: "Cut" },
          },
        ],
      } as unknown as Partial<FloorOperation>);
      for (const name of [
        "production:floor.report.good",
        "production:floor.report.scrap",
        "production:floor.finish.title",
      ]) {
        const button = screen.getByRole("button", { name });
        expect((button as HTMLButtonElement).disabled).toBe(stuck);
      }
    },
  );

  it("asks why before pieces are scrapped", async () => {
    m.api.reportPieces.mockResolvedValue({});
    await open();
    press("production:floor.report.scrap");
    fireEvent.change(screen.getByLabelText("production:floor.report.howMany"), {
      target: { value: "2" },
    });
    const send = () =>
      screen.getByRole("button", { name: /floor.report.send/ });
    expect(send()).toBeDisabled();
    press("Burr");
    fireEvent.click(send());
    await waitFor(() => expect(m.api.reportPieces).toHaveBeenCalled());
    expect(m.api.reportPieces.mock.calls[0]?.[1]).toMatchObject({
      kind: "scrap",
      quantity: "2",
      reasonId: "r1",
    });
    expect(await screen.findByText(/floor.report.done/)).toBeInTheDocument();
  });

  it("finishes with one tap when nothing is missing", async () => {
    m.api.finishOperation.mockResolvedValue({
      orderStatus: "in_progress",
      next: [{ id: "op2", name: "Weld", status: "ready", workCenter: null }],
    });
    await open({ shortQuantity: "0", goodQuantity: "10" });
    m.api.getFloorOperation.mockResolvedValue(operation({ status: "done" }));
    press("production:floor.finish.title");
    expect(
      await screen.findByText(
        'production:floor.finish.doneNext {"next":"Weld"}',
      ),
    ).toBeInTheDocument();
    // The way on, without going back to the queue first.
    expect(
      await screen.findByText(
        'production:floor.finish.openNext {"name":"Weld"}',
      ),
    ).toBeInTheDocument();
  });

  it("offers the rest of the pieces, and wants a reason to finish short", async () => {
    const problem = {
      code: "finish_short",
      severity: "warn",
      message: "",
      values: { short: "3", target: "10" },
    };
    await open({
      goodQuantity: "7",
      shortQuantity: "3",
      finishProblems: [problem] as unknown as FloorOperation["finishProblems"],
    });
    m.api.finishOperation.mockRejectedValueOnce(
      new HttpError(
        409,
        JSON.stringify({ code: "PREFLIGHT_WARNINGS", problems: [problem] }),
      ),
    );
    press("production:floor.finish.title");
    expect(m.api.finishOperation).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /floor.finish.reportRest/ }),
    ).toBeEnabled();
    const short = screen.getByRole("button", {
      name: "production:floor.finish.short",
    });
    expect(short).toBeDisabled();
    fireEvent.change(
      screen.getByLabelText("production:floor.finish.shortReason"),
      { target: { value: "Bar stock ran out" } },
    );
    fireEvent.click(short);
    // The warning is asked about; accepting it sends its code.
    const dialog = await screen.findByRole("alertdialog");
    m.api.finishOperation.mockResolvedValue({ orderStatus: "x", next: [] });
    const buttons = within(dialog).getAllByRole("button");
    fireEvent.click(buttons.at(-1) as HTMLElement);
    await waitFor(() =>
      expect(m.api.finishOperation.mock.calls[1]?.[1]).toMatchObject({
        shortReason: "Bar stock ran out",
        acknowledgedWarnings: ["finish_short"],
      }),
    );
  });

  it("passes a work instruction's required steps only for a supervisor", async () => {
    const problems = [
      {
        code: "instruction_not_finished",
        severity: "block",
        message: "",
        values: {},
      },
    ] as unknown as FloorOperation["finishProblems"];
    const anyway = () =>
      screen.queryByRole("button", { name: "production:floor.finish.anyway" });
    m.supervise = false;
    await open({ finishProblems: problems, canOverride: true });
    press("production:floor.finish.title");
    expect(anyway()).toBeNull();
    cleanup();
    m.supervise = true;
    await open({ finishProblems: problems, canOverride: true });
    press("production:floor.finish.title");
    expect(anyway()).not.toBeNull();
  });

  it("keeps an action without a connection, and shows it as done", async () => {
    m.queue = true;
    await open();
    press("production:floor.start.labour");
    await waitFor(() => expect(m.changes).toHaveLength(1));
    expect(m.api.startOperation).not.toHaveBeenCalled();
    expect(m.changes[0]).toMatchObject({
      kind: "floor.start",
      payload: { workspaceId: "w1", operationId: "op1" },
    });
    const shown = client.getQueryData<FloorOperation>(
      floorKeys.operation("w1", "op1"),
    );
    expect(shown?.status).toBe("in_progress");
    expect(
      await screen.findByRole("button", { name: /floor.start.pause/ }),
    ).toBeInTheDocument();
  });

  it("starts with the space bar, but not for a scanner that types one", async () => {
    m.api.startOperation.mockResolvedValue({ timeEntryId: "e1" });
    await open();
    vi.useFakeTimers();
    const space = () => fireEvent.keyDown(document.body, { code: "Space" });
    try {
      space();
      fireEvent.keyDown(document.body, { code: "KeyA" });
      act(() => vi.advanceTimersByTime(500));
      expect(m.changes).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
    await new Promise((done) => setTimeout(done, 120));
    space();
    await waitFor(() => expect(m.changes).toHaveLength(1));
  });

  it("only shows the work to someone who can't report", async () => {
    await open({ canReport: false });
    expect(screen.getByText("production:floor.readOnly")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("why work stopped", () => {
  const mine = { id: "e1", kind: "labour", user: null, mine: true };
  const stop = {
    id: "s1",
    operation: { id: "op1", name: "Cut" },
    stoppedBy: { id: "u1", name: "Ada" },
    stoppedAt: new Date().toISOString(),
    resumedAt: null,
    reasonId: null,
    reason: null,
    note: null,
    canExplain: true,
  } as unknown as FloorOperation["stop"];
  const reasons = {
    scrap: [],
    rework: [],
    stop: [{ id: "r9", name: "No material" }],
  };
  const paused = {
    status: "paused" as const,
    running: [] as FloorOperation["running"],
    stop,
    reasons,
  };

  it("asks after the timer stopped, also without a connection", async () => {
    m.queue = true;
    await open({
      reasons,
      running: [{ ...mine, startedAt: new Date().toISOString() }],
    } as Partial<FloorOperation>);
    press(/floor.start.pause/);
    fireEvent.click(await screen.findByRole("button", { name: "No material" }));
    press("production:floor.stop.save");
    await waitFor(() => expect(m.changes).toHaveLength(2));
    expect(m.changes.map(({ kind }) => kind)).toEqual([
      "floor.pause",
      "floor.stop_reason",
    ]);
    // The server has not named the stop yet: the newest one is meant.
    const input = m.changes[1]?.payload.input;
    expect(input).toMatchObject({ reasonId: "r9", note: null });
    expect(input).not.toHaveProperty("stopId");
    expect(await screen.findByText("No material")).toBeTruthy();
  });

  it("can be passed over, or said better later", async () => {
    m.api.explainStop.mockResolvedValue({ stopId: "s1" });
    await open(paused as Partial<FloorOperation>);
    press("production:floor.close");
    expect(screen.queryByText("production:floor.stop.title")).toBeNull();
    press("production:floor.stop.change");
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Truck is late" },
    });
    press("production:floor.stop.save");
    await waitFor(() =>
      expect(m.api.explainStop.mock.calls[0]?.[1]).toMatchObject({
        stopId: "s1",
        reasonId: null,
        note: "Truck is late",
      }),
    );
  });

  it("comes before anything else where a reason is required", async () => {
    await open({
      ...paused,
      stopReasonRequired: true,
    } as Partial<FloorOperation>);
    expect(screen.getByText("production:floor.stop.title")).toBeTruthy();
    for (const name of ["production:floor.close", /floor.start.labour/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("is not asked of someone else, nor where a shop has no reasons", async () => {
    await open({
      ...paused,
      reasons: { scrap: [], rework: [], stop: [] },
    } as Partial<FloorOperation>);
    expect(screen.queryByText("production:floor.stop.title")).toBeNull();
    cleanup();
    client.clear();
    await open({
      ...paused,
      stop: { ...stop, canExplain: false },
    } as Partial<FloorOperation>);
    expect(screen.queryByText("production:floor.stop.title")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "production:floor.stop.change" }),
    ).toBeNull();
  });
});

describe("the part in 3D", () => {
  const show = (view?: string) =>
    withClient(
      <OperationScreen
        workspaceId="w1"
        operation={operation({
          steps: [],
          inspection: null,
          instruction: null,
          tools: [],
          parameters: [],
          workInstruction: null,
        } as unknown as Partial<FloorOperation>)}
        search={view ? { view } : {}}
      />,
    );

  it("has a tab only when the part has a model to open", async () => {
    show();
    await waitFor(() =>
      expect(m.api.listOperationModels).toHaveBeenCalledWith({
        workspaceId: "w1",
        operationId: expect.any(String),
      }),
    );
    expect(screen.queryByText("production:floor.tabs.model")).toBeNull();
    cleanup();
    client.clear();
    m.api.listOperationModels.mockResolvedValue({
      files: [{ id: "f1", fileName: "part.step" }],
    });
    show("model");
    expect(await screen.findByText("model part.step")).toBeInTheDocument();
    expect(
      screen.getAllByText("production:floor.tabs.model").length,
    ).toBeGreaterThan(0);
  });
});

describe("the piece in hand", () => {
  const unit = (lotId: string, status = "in_progress") => ({
    lotId,
    number: lotId.toUpperCase(),
    position: 1,
    status,
    lotStatus: "available",
    good: false,
  });
  const show = (units: unknown[], search: { unit?: string }) =>
    withClient(
      <OperationScreen
        workspaceId="w1"
        operation={operation({
          itemTracking: "serial",
          units,
          steps: [],
          inspection: null,
          instruction: null,
          tools: [],
          parameters: [],
          workInstruction: { id: "i1", name: "Fit the seal", version: 1 },
        } as unknown as Partial<FloorOperation>)}
        search={{ view: "instruction", ...search }}
      />,
    );

  it.each([
    ["the unit that was opened", ["s1", "s2"], "s2", "s2"],
    ["the only unit of the order", ["s1"], undefined, "s1"],
    ["no unit when none is chosen", ["s1", "s2"], undefined, "no unit"],
    ["no unit the order doesn't have", ["s1", "s2"], "other", "no unit"],
  ])("starts the instruction for %s", (_, units, chosen, expected) => {
    show(
      units.map((id) => unit(id)),
      { unit: chosen },
    );
    expect(screen.getByText(`instruction for ${expected}`)).toBeInTheDocument();
  });

  it("is chosen already when pieces are reported", () => {
    show([unit("s1"), unit("s2")], { unit: "s2" });
    press("production:floor.report.good");
    expect(
      screen.getByRole("button", { name: "S2", pressed: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "S1", pressed: false }),
    ).toBeInTheDocument();
  });

  it("is added by a scan, which reports nothing yet", () => {
    show([unit("s1"), unit("s2")], {});
    press("production:floor.report.good");
    const field = screen.getByLabelText("production:floor.report.scanUnit");
    // A form inside the report's form would send the report on Enter.
    expect(document.querySelector("form form")).toBeNull();
    fireEvent.change(field, { target: { value: "s2" } });
    fireEvent.submit(field.closest("form") ?? field);
    expect(
      screen.getByRole("button", { name: "S2", pressed: true }),
    ).toBeInTheDocument();
    expect(m.api.reportPieces).not.toHaveBeenCalled();
  });
});

describe("my work", () => {
  const show = async (work: Record<string, unknown>) => {
    m.api.getMyWork.mockResolvedValue({
      running: [],
      assigned: [],
      recent: [],
      todaySeconds: 0,
      ...work,
    });
    withClient(<MyWork workspaceId="w1" onStation={vi.fn()} />);
    await screen.findByText(/floor.shift.today/);
  };
  const cards = () =>
    screen.getAllByRole("link").map((link) => link.getAttribute("href"));

  it("lists each operation once", async () => {
    await show({
      assigned: [card("a")],
      recent: [card("a"), card("done", { status: "done" }), card("b")],
    });
    // What was left unfinished comes before what is done.
    expect(cards().map((href) => href?.split("/").at(-1))).toEqual([
      "a",
      "b",
      "done",
    ]);
  });

  const endShift = async () => {
    m.api.endShift.mockResolvedValue({ stopped: 1 });
    await show({ running: [card("a")] });
    press("production:floor.shift.end");
    await screen.findByText(/floor.shift.ended|floor.savedOnDevice/);
  };

  it("locks a shared device once the shift has ended", async () => {
    m.onDevice = true;
    await endShift();
    expect(m.changes.map(({ kind }) => kind)).toEqual(["floor.end_shift"]);
    await waitFor(() => expect(m.lock).toHaveBeenCalledTimes(1));
  });

  it("keeps a person's own device open, and never locks on a queued end", async () => {
    await endShift();
    expect(m.lock).not.toHaveBeenCalled();
    cleanup();
    client.clear();
    m.onDevice = true;
    m.queue = true;
    await endShift();
    expect(screen.getByText("production:floor.savedOnDevice")).toBeVisible();
    expect(m.lock).not.toHaveBeenCalled();
  });

  it("offers to clock out with the end of the shift, before a device locks", async () => {
    m.onDevice = true;
    m.clock = {
      timeZone: "UTC",
      open: { id: "a1", clockIn: "2026-03-03T06:00:00Z", forgotten: false },
    };
    const order: string[] = [];
    m.clockOut.mockImplementation(async () => order.push("clock out"));
    m.api.endShift.mockImplementation(async () => {
      order.push("end");
      return { stopped: 1 };
    });
    await show({ running: [card("a")] });
    press("production:floor.shift.end");
    expect(m.api.endShift).not.toHaveBeenCalled();
    press("production:floor.shift.endAndClockOut");
    await waitFor(() => expect(m.lock).toHaveBeenCalledTimes(1));
    expect(order).toEqual(["clock out", "end"]);
  });

  it("leaves the device open when the server refuses the end", async () => {
    m.onDevice = true;
    m.api.endShift.mockRejectedValue(new HttpError(409, "nope"));
    await show({ running: [card("a")] });
    press("production:floor.shift.end");
    await screen.findByText(/floor.failed|floor.unreachable|nope/);
    expect(m.lock).not.toHaveBeenCalled();
  });

  it("offers the station the staffing plan gives the person today", async () => {
    await show({ assigned: [card("a")] });
    expect(
      screen.queryByRole("button", { name: /floor.mine.stationToday/ }),
    ).toBeNull();
    cleanup();
    client.clear();
    await show({
      assigned: [card("a")],
      stationToday: { id: "wc1", name: "Saw 1" },
    });
    expect(
      screen.getByRole("button", {
        name: 'production:floor.mine.stationToday {"name":"Saw 1"}',
      }),
    ).toBeVisible();
  });

  it("says that nothing is assigned only when nothing runs", async () => {
    await show({ running: [card("a")] });
    expect(screen.queryByText("production:floor.mine.nothing")).toBeNull();
    cleanup();
    client.clear();
    await show({});
    expect(
      screen.getByText("production:floor.mine.nothing"),
    ).toBeInTheDocument();
  });
});

describe("a scan at the floor", () => {
  const scan = (code: string) => {
    const field = screen.getByLabelText("production:floor.scan.label");
    fireEvent.change(field, { target: { value: code } });
    fireEvent.submit(field.closest("form") ?? field);
  };

  it("opens the one thing it names, and writes nothing", async () => {
    m.api.scanFloorLabel.mockResolvedValue({
      matches: [{ type: "unit", id: "lot1", label: "SN-1", detail: "" }],
    });
    withClient(<FloorScan workspaceId="w1" />);
    scan("SN-1");
    await waitFor(() =>
      expect(m.navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          params: { workspaceId: "w1", lotId: "lot1" },
        }),
      ),
    );
    expect(m.changes).toEqual([]);
  });

  it("asks which one, and says when there is none", async () => {
    m.api.scanFloorLabel.mockResolvedValueOnce({
      matches: [
        { type: "operation", id: "op1", label: "Cut", detail: "WO-1" },
        { type: "operation", id: "op2", label: "Weld", detail: "WO-1" },
      ],
    });
    withClient(<FloorScan workspaceId="w1" />);
    scan("WO-1");
    fireEvent.click(await screen.findByRole("button", { name: /Weld/ }));
    expect(m.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { workspaceId: "w1", operationId: "op2" },
      }),
    );
    m.api.scanFloorLabel.mockResolvedValueOnce({ matches: [] });
    scan("X-9");
    expect(
      await screen.findByText('production:floor.scan.none {"code":"X-9"}'),
    ).toBeInTheDocument();
  });
});

describe("the queue board", () => {
  const columns = [
    { id: "saw", name: "Saw", cards: [card("a"), card("b"), card("c")] },
    { id: "laser", name: "Laser", cards: [card("d")] },
  ];

  it("reads where a card was dropped", () => {
    const drop = (id: string, over: string) => dropPlace(columns, id, over);
    expect(drop("a", "b")).toEqual({ column: "saw", place: { after: "b" } });
    expect(drop("c", "a")).toEqual({ column: "saw", place: { before: "a" } });
    expect(drop("a", "d")).toEqual({ column: "laser", place: { before: "d" } });
    expect(drop("a", "column:laser")).toEqual({
      column: "laser",
      place: "last",
    });
    expect(drop("c", "column:saw")).toBeNull();
    expect(drop("a", "a")).toBeNull();
  });

  const board = (onPlan?: () => void, queues = true) =>
    withClient(
      <QueueBoard
        workspaceId="w1"
        label="Queue"
        columns={columns}
        workCenters={[]}
        queues={queues}
        onPlan={onPlan}
      />,
    );

  it("moves and assigns from a card's menu, without a drag", async () => {
    const onPlan = vi.fn();
    board(onPlan);
    const saw = screen.getByRole("region", { name: "Saw" });
    fireEvent.click(
      within(saw).getByRole("button", {
        name: 'production:queue.actions {"name":"Cut b"}',
      }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "production:queue.down" }),
    );
    expect(onPlan).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), {
      position: { after: "c" },
    });
  });

  it("offers nothing to move to someone who can't plan, or between statuses", () => {
    board();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(4);
    cleanup();
    board(vi.fn(), false);
    expect(
      screen.queryByRole("button", { name: /production:queue.drag/ }),
    ).toBeNull();
    expect(
      screen.getAllByRole("button", { name: /production:queue.actions/ }),
    ).toHaveLength(4);
  });

  it("reads which status a card was dropped on", () => {
    const status = (id: string, over: string) => statusDrop(columns, id, over);
    expect(status("a", "d")).toBe("laser");
    expect(status("a", "column:laser")).toBe("laser");
    expect(status("d", "column:saw")).toBe("saw");
    expect(status("a", "b")).toBeNull();
    expect(status("a", "column:saw")).toBeNull();
    expect(status("x", "d")).toBeNull();
  });

  it("drags between statuses only for someone who may report", () => {
    withClient(
      <QueueBoard
        workspaceId="w1"
        label="Queue"
        columns={columns}
        workCenters={[]}
        queues={false}
        onMove={vi.fn()}
      />,
    );
    expect(
      screen.getAllByRole("button", { name: /production:queue.drag/ }),
    ).toHaveLength(4);
  });
});
