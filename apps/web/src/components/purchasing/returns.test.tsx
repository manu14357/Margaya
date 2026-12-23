import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ReturnableLine,
  SupplierReturn,
} from "@/fetchers/purchasing/returns";
import {
  RestockingFeeDialog,
  ReturnLinesDialog,
  returnLineInputs,
} from "./return-dialogs";

const m = vi.hoisted(() => ({
  navigate: vi.fn(),
  listReturnableLines: vi.fn(),
  createSupplierReturn: vi.fn(),
  setSupplierReturnLines: vi.fn(),
  updateSupplierReturn: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => m.navigate }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/fetchers/purchasing/returns", async (original) => ({
  ...(await original<object>()),
  listReturnableLines: m.listReturnableLines,
  createSupplierReturn: m.createSupplierReturn,
  setSupplierReturnLines: m.setSupplierReturnLines,
  updateSupplierReturn: m.updateSupplierReturn,
}));

const line = (patch: Partial<ReturnableLine>): ReturnableLine =>
  ({
    receiptLineId: "r1",
    documentNumber: "RC-1",
    itemNumber: "BOLT",
    itemName: "Bolt",
    unitCode: "EA",
    received: "10",
    returnable: "4",
    ...patch,
  }) as ReturnableLine;

beforeEach(() => {
  m.listReturnableLines.mockResolvedValue({
    lines: [
      line({}),
      line({ receiptLineId: "r2", itemNumber: "NUT", returnable: "0" }),
    ],
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = (existing?: SupplierReturn) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReturnLinesDialog
        workspaceId="w"
        orderId="o"
        existing={existing}
        open
        onOpenChange={vi.fn()}
      />
    </QueryClientProvider>,
  );
const quantity = (item: string) =>
  screen.findByLabelText(`purchasing:returns.quantityFor {"item":"${item}"}`);

describe("returnLineInputs", () => {
  it("takes the lines with a quantity, each with its reason or the shared one", () => {
    const drafts = {
      a: { quantity: "2", reason: "" },
      b: { quantity: "1.5", reason: " Bent " },
      c: { quantity: "", reason: "Not going" },
    };
    expect(returnLineInputs(drafts, "Wrong part")).toEqual([
      { receiptLineId: "a", quantity: "2", reason: "Wrong part" },
      { receiptLineId: "b", quantity: "1.5", reason: "Bent" },
    ]);
    expect(returnLineInputs(drafts, " ")).toBeNull();
    expect(returnLineInputs({}, "Wrong part")).toBeNull();
    expect(
      returnLineInputs({ a: { quantity: "0", reason: "x" } }, ""),
    ).toBeNull();
  });
});

describe("ReturnLinesDialog", () => {
  it("starts a return and opens it", async () => {
    m.createSupplierReturn.mockResolvedValue({ id: "ret", number: "RTS-1" });
    open();
    fireEvent.change(await quantity("BOLT"), { target: { value: "3" } });
    const start = screen.getByRole("button", {
      name: "purchasing:returns.start",
    });
    // No reason yet.
    expect((start as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("purchasing:returns.reason"), {
      target: { value: "Bent" },
    });
    fireEvent.click(start);
    await waitFor(() => expect(m.navigate).toHaveBeenCalled());
    expect(m.createSupplierReturn).toHaveBeenCalledWith("w", {
      purchaseOrderId: "o",
      reason: "Bent",
      lines: [{ receiptLineId: "r1", quantity: "3", reason: "Bent" }],
    });
  });

  it("closes a line with nothing left, unless the draft itself holds it", async () => {
    open();
    expect(((await quantity("NUT")) as HTMLInputElement).disabled).toBe(true);
    cleanup();
    open({
      id: "ret",
      number: "RTS-1",
      reason: null,
      lines: [{ receiptLineId: "r2", quantity: "2", reason: "Rust" }],
    } as SupplierReturn);
    const nut = (await quantity("NUT")) as HTMLInputElement;
    expect(nut.disabled).toBe(false);
    expect(nut.value).toBe("2");
  });
});

describe("RestockingFeeDialog", () => {
  const fee = (restockingFee: string | null) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RestockingFeeDialog
          workspaceId="w"
          value={
            {
              id: "ret1",
              number: "RTS-1",
              currency: "USD",
              restockingFee,
            } as SupplierReturn
          }
          open
          onOpenChange={vi.fn()}
        />
      </QueryClientProvider>,
    );

  it("saves the fee, and clears it when emptied", async () => {
    m.updateSupplierReturn.mockResolvedValue({});
    fee("12.5000");
    const box = screen.getByLabelText(
      "purchasing:returns.fee.label",
    ) as HTMLInputElement;
    expect(box.value).toBe("12.5");
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.click(screen.getByText("purchasing:returns.save"));
    await waitFor(() =>
      expect(m.updateSupplierReturn).toHaveBeenCalledWith("w", "ret1", {
        restockingFee: null,
      }),
    );
  });
});
