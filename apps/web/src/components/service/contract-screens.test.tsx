import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContractDetail } from "@/fetchers/service/contracts";
import type { ServiceJob } from "@/fetchers/service/jobs";
import type { JobMutations } from "@/hooks/mutations/service/use-job-mutations";

const spies = vi.hoisted(() => ({
  update: vi.fn(),
  contracts: vi.fn(),
  plans: vi.fn(),
  success: vi.fn(),
  /** Permission checks that answer no; the rest say yes. */
  denied: new Set<string>(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: () => undefined },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: spies.success, error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy(
      {},
      { get: (_, name) => () => !spies.denied.has(String(name)) },
    ) as object,
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: () => null,
}));
vi.mock("@/components/customers/customer-picker", () => ({
  CustomerPicker: () => null,
}));
vi.mock("@/hooks/queries/customers/use-customers", () => ({
  useCustomer: () => ({ data: undefined }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/service/use-units", () => ({
  useUnitOptions: () => ({ data: { units: [], nextCursor: null } }),
  useUnit: () => ({ data: undefined }),
}));
vi.mock("@/hooks/queries/service/use-contracts", () => ({
  useContracts: spies.contracts,
  usePlans: spies.plans,
}));
vi.mock("@/hooks/mutations/service/use-contract-mutations", () => ({
  useCreateContract: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useContractMutations: () => ({
    update: { mutateAsync: spies.update, isPending: false },
  }),
  usePlanMutations: () =>
    new Proxy({}, { get: () => ({ mutate: vi.fn(), isPending: false }) }),
}));
vi.mock("./plan-form-dialog", () => ({ PlanFormDialog: () => null }));
vi.mock("./job-edit-dialog", () => ({ JobEditDialog: () => null }));

const { ContractFormDialog, contractChanges, draftOf, draftProblems } =
  await import("./contract-form-dialog");
const { ContractsTab } = await import("./contracts-tab");
const { PlansTab } = await import("./plans-tab");
const { CompleteDialog } = await import("./job-dialogs");
const { getNotificationContent } = await import("@/lib/notification-text");
const { useSearchText } = await import("@/components/inventory/list-parts");

const contract = (patch: Partial<ContractDetail> = {}) =>
  ({
    id: "c1",
    number: "SC-1",
    name: "Gold",
    customer: { id: "cu1", name: "Acme" },
    state: "active",
    startsOn: "2026-01-01",
    endsOn: "2027-01-10",
    billing: "included",
    renewalNoticeDays: 30,
    used: { visits: 0, hours: "0" },
    units: [
      { id: "u1", name: "Pump", serialNumber: "SN-1", moved: true },
      { id: "u2", name: "Fan", serialNumber: null, moved: false },
    ],
    sites: [],
    ...patch,
  }) as unknown as ContractDetail;

beforeEach(() => {
  vi.clearAllMocks();
  spies.denied.clear();
  spies.update.mockResolvedValue({});
});
afterEach(cleanup);

describe("the contract form", () => {
  const form = (value: ContractDetail) => (
    <ContractFormDialog
      workspaceId="w1"
      contract={value}
      open
      onOpenChange={vi.fn()}
    />
  );

  it("keeps a renewal that someone else made while it was open", async () => {
    const view = render(form(contract()));
    fireEvent.change(screen.getByDisplayValue("Gold"), {
      target: { value: "Platinum" },
    });
    view.rerender(form(contract({ endsOn: "2028-01-10" })));
    fireEvent.click(screen.getByText("service:contracts.form.save"));
    await waitFor(() => expect(spies.update).toHaveBeenCalledTimes(1));
    expect(spies.update).toHaveBeenCalledWith({ name: "Platinum" });
  });

  it("shows the fee only to people who may also make invoices", () => {
    const view = render(form(contract()));
    expect(
      screen.getByLabelText("service:contracts.fee.amount"),
    ).toBeInTheDocument();
    view.unmount();
    spies.denied.add("canCreateSalesInvoices");
    render(form(contract({ billing: "contract_rate" })));
    expect(screen.queryByLabelText("service:contracts.fee.amount")).toBeNull();
    expect(
      screen.getByLabelText("service:contracts.fields.contractRate"),
    ).toBeInTheDocument();
  });

  it("lists covered units the search doesn't, so they can be taken off", async () => {
    render(form(contract()));
    fireEvent.click(screen.getByRole("checkbox", { name: /Pump/ }));
    fireEvent.click(screen.getByText("service:contracts.form.save"));
    await waitFor(() => expect(spies.update).toHaveBeenCalledTimes(1));
    expect(spies.update).toHaveBeenCalledWith({
      unitIds: ["u2"],
      customerSiteIds: [],
    });
  });

  it("takes a decimal comma", () => {
    const before = { ...draftOf(null, "cu1"), name: "Gold" };
    const draft = { ...before, includedHours: "2,5", contractRate: "65,5" };
    expect(draftProblems(draft)).toEqual([]);
    expect(contractChanges(draft, before, true, true)).toEqual({
      includedHours: "2.5",
      contractRate: "65.5",
    });
  });
});

describe("lists longer than a page", () => {
  const many = { isPending: false, isError: false };

  it("pages contracts, and a filter goes back to the first page", () => {
    spies.contracts.mockReturnValue({
      ...many,
      data: { contracts: [contract()], total: 120 },
    });
    const onSearchChange = vi.fn();
    render(
      <ContractsTab
        workspaceId="w1"
        search={{ page: "2" }}
        onSearchChange={onSearchChange}
      />,
    );
    expect(spies.contracts).toHaveBeenCalledWith("w1", {
      limit: "50",
      offset: "50",
    });
    fireEvent.click(screen.getByText("purchasing:quotes.list.next"));
    expect(onSearchChange).toHaveBeenCalledWith({ page: "3" });
  });

  it("pages plans", () => {
    const plan = {
      id: "p1",
      name: "Yearly",
      unit: { id: "u1", name: "Pump" },
      customer: { id: "cu1", name: "Acme" },
      everyMonths: 12,
      everyHours: null,
      nextDueOn: "2027-01-10",
      hoursLeft: null,
      active: true,
      due: false,
      lastJob: null,
    };
    spies.plans.mockReturnValue({
      ...many,
      data: { plans: [plan], total: 51 },
    });
    const onSearchChange = vi.fn();
    render(
      <PlansTab workspaceId="w1" search={{}} onSearchChange={onSearchChange} />,
    );
    fireEvent.click(screen.getByText("purchasing:quotes.list.next"));
    expect(onSearchChange).toHaveBeenCalledWith({ page: "2" });
  });
});

describe("a search typed while the filters change", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("uses the address of the moment it is sent", () => {
    const [before, after] = [vi.fn(), vi.fn()];
    const { result, rerender } = renderHook(
      ({ q, onChange }) => useSearchText(q, onChange),
      { initialProps: { q: "pump", onChange: before } },
    );
    // Clear filters: the box empties first, the address follows.
    act(() => result.current[1](""));
    rerender({ q: "", onChange: after });
    act(() => void vi.advanceTimersByTime(1_000));
    expect(before).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
    // Another filter changes before the pause in typing ends.
    const newest = vi.fn();
    act(() => result.current[1]("fan"));
    rerender({ q: "", onChange: newest });
    act(() => void vi.advanceTimersByTime(1_000));
    expect(after).not.toHaveBeenCalled();
    expect(newest).toHaveBeenCalledWith("fan");
  });
});

describe("finishing a job", () => {
  const finish = async (answer: ServiceJob | null) => {
    const job = {
      id: "j1",
      number: "SJ-1",
      findings: null,
      resolution: "Done",
      signature: null,
      signedByName: null,
    } as unknown as ServiceJob;
    const mutateAsync = vi.fn().mockResolvedValue(answer);
    render(
      <CompleteDialog
        job={job}
        mutations={
          {
            complete: { mutateAsync, isPending: false },
          } as unknown as JobMutations
        }
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("service:jobs.actions.complete"));
    await waitFor(() => expect(spies.success).toHaveBeenCalledTimes(1));
    return spies.success.mock.calls[0]?.[0];
  };

  it("says that it waits on the device when there is no connection", async () => {
    expect(await finish(null)).toBe("service:floor.queued");
  });

  it("says completed once the server has it", async () => {
    expect(await finish({ id: "j1" } as ServiceJob)).toBe(
      "service:jobs.toast.completed",
    );
  });
});

describe("the renewal notice", () => {
  it("shows the end as a date, not as it is stored", () => {
    const content = getNotificationContent(
      {
        type: "service_contract_renewal",
        content: "fallback",
        eventData: { endsOn: "2027-01-10" },
      } as Parameters<typeof getNotificationContent>[0],
      (_key, options) => String(options?.endsOn),
    );
    expect(content).toContain("2027");
    expect(content).not.toBe("2027-01-10");
  });
});

describe("the contract fee", () => {
  const withFee = contract({
    fee: {
      amount: "100",
      currency: "USD",
      frequency: "monthly",
      nextBillingOn: "2026-02-01",
    },
  } as Partial<ContractDetail>);

  it("sends the fee whole, null to remove it, and nothing without the rights", () => {
    const before = draftOf(contract());
    expect(before.feeAmount).toBe("");
    expect(
      contractChanges(
        {
          ...before,
          feeAmount: "100",
          feeFrequency: "quarterly",
          nextBillingOn: "2026-02-01",
        },
        before,
        true,
        true,
      ).fee,
    ).toEqual({
      amount: "100",
      frequency: "quarterly",
      nextBillingOn: "2026-02-01",
    });
    const kept = draftOf(withFee);
    expect(
      contractChanges({ ...kept, feeAmount: "" }, kept, true, true).fee,
    ).toBe(null);
    expect(
      contractChanges(
        { ...kept, nextBillingOn: "2026-03-01" },
        kept,
        true,
        true,
      ).fee,
    ).toEqual({
      amount: "100",
      frequency: "monthly",
      nextBillingOn: "2026-03-01",
    });
    expect(contractChanges(kept, kept, true, true).fee).toBeUndefined();
    expect(
      contractChanges({ ...before, feeAmount: "100" }, before, false, false)
        .fee,
    ).toBeUndefined();
    // Prices without the right to make invoices: the rate, not the fee.
    expect(
      contractChanges(
        { ...before, contractRate: "80", feeAmount: "100" },
        before,
        true,
        false,
      ),
    ).toEqual({ contractRate: "80" });
    expect(draftProblems({ ...before, feeAmount: "0" })).toContain("feeAmount");
  });
});
