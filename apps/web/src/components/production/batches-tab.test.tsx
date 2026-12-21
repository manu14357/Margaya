import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import { BatchesTab, batchGroups } from "./batches-tab";

type Props = ComponentProps<typeof BatchesTab>;

const m = vi.hoisted(() => ({
  batches: [] as unknown[],
  cards: [] as unknown[],
  rights: new Map<string, unknown>(),
  cancel: vi.fn(),
  finish: vi.fn(),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateWorkOrders: () => true,
    canReportWorkOrders: () => true,
  }),
}));
vi.mock("@/hooks/queries/project/use-project-rights", () => ({
  default: () => ({ data: m.rights }),
}));
vi.mock("./explain-posting", () => ({
  useExplainPosting: () => () => "explained",
}));
vi.mock("@/hooks/queries/production/use-extras", () => ({
  useOperationBatches: () => ({ data: { batches: m.batches } }),
}));
vi.mock("@/hooks/queries/production/use-floor", () => ({
  useFloorQueue: () => ({ data: { cards: m.cards } }),
}));
vi.mock("@/hooks/queries/production/use-work-orders", () => ({
  useProductionSettings: () => ({ data: { finishShort: "warn" } }),
}));
vi.mock("@/hooks/mutations/production/use-extras-mutations", () => ({
  useStartBatch: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateBatch: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelBatch: () => ({ mutate: m.cancel, isPending: false }),
  useFinishBatch: () => ({ mutate: m.finish, isPending: false }),
}));

const batch = (status: string) => ({
  id: "b1",
  number: "OB-1",
  status,
  note: null,
  workCenterName: null,
  members: ["op1", "op2"].map((operationId, at) => ({
    operationId,
    operationName: "Bend",
    workOrderNumber: `WO-${at + 1}`,
    itemName: "Bracket",
    goodQuantity: "0",
    targetQuantity: "4",
    status: "in_progress",
  })),
});
const press = (name: string | RegExp, inside: HTMLElement = document.body) =>
  fireEvent.click(within(inside).getByRole("button", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  m.cards = [];
  m.rights = new Map();
});
afterEach(cleanup);

describe("cancelling a batch", () => {
  it.each([
    ["running", "production:batches.cancelRunning"],
    ["planned", "production:batches.cancelPlanned"],
  ])("asks first, and says what is lost on a %s one", (status, text) => {
    m.batches = [batch(status)];
    render(<BatchesTab {...({ workspaceId: "w1" } as Props)} />);
    press("production:batches.cancel");
    expect(m.cancel).not.toHaveBeenCalled();
    const question = screen.getByRole("alertdialog");
    expect(within(question).getByText(text)).toBeInTheDocument();
    press("production:batches.cancel", question);
    expect(m.cancel).toHaveBeenCalledWith("b1", expect.anything());
  });
});

describe("a new batch", () => {
  const card = (
    id: string,
    name: string,
    processId: string | null = null,
    more: object = {},
  ) =>
    ({
      id,
      name,
      status: "ready",
      process: processId ? { id: processId, name: processId } : null,
      inBatch: false,
      project: { id: "p1" },
      order: { number: `WO-${id}` },
      item: { name: "Bracket" },
      ...more,
    }) as never;
  const ids = (cards: never[]) =>
    batchGroups(cards).map(([, group]) =>
      (group as { id: string }[]).map((one) => one.id),
    );

  it("groups by name and process, as the server checks them", () => {
    expect(
      ids([
        card("1", "Bend", "press"),
        card("2", "bend ", "press"),
        card("3", "Bend", "roll"),
        card("4", "Bend"),
        card("5", "Bend"),
        card("6", "Coat", "roll"),
      ]),
    ).toEqual([
      ["1", "2"],
      ["4", "5"],
    ]);
  });

  it("leaves out what is in a batch or finished", () => {
    expect(
      ids([
        card("1", "Bend"),
        card("2", "Bend", null, { inBatch: true }),
        card("3", "Bend", null, { status: "done" }),
      ]),
    ).toEqual([]);
  });

  it("leaves out projects where my role can't plan", () => {
    m.cards = [
      card("1", "Bend"),
      card("2", "Bend", null, { project: { id: "p2" } }),
    ];
    m.rights.set("p2", { statements: { work_order: ["read"] } });
    const view = () => {
      render(<BatchesTab {...({ workspaceId: "w1" } as Props)} />);
      fireEvent.click(
        screen.getAllByRole("button", {
          name: "production:batches.new",
        })[0] as HTMLElement,
      );
      return screen.queryByText("production:batches.noGroups");
    };
    expect(view()).not.toBeNull();
    cleanup();
    m.rights.set("p2", { statements: { work_order: ["read", "update"] } });
    expect(view()).toBeNull();
  });
});

describe("finishing a batch", () => {
  it("asks again about warnings once a number changed", () => {
    m.batches = [batch("running")];
    const body = JSON.stringify({
      problems: [{ code: "finish_short", severity: "warn" }],
    });
    m.finish.mockImplementation((_, { onError }) =>
      onError(new HttpError(409, body)),
    );
    render(<BatchesTab {...({ workspaceId: "w1" } as Props)} />);
    press("production:batches.finish");
    const dialog = screen.getByRole("dialog");
    const sent = () => m.finish.mock.calls.at(-1)?.[0].acknowledgedWarnings;
    press("production:batches.finish", dialog);
    expect(sent()).toEqual([]);
    press("production:batches.finish", dialog);
    expect(sent()).toEqual(["finish_short"]);
    fireEvent.change(within(dialog).getAllByRole("textbox")[0] as HTMLElement, {
      target: { value: "3" },
    });
    press("production:batches.finish", dialog);
    expect(sent()).toEqual([]);
  });
});
