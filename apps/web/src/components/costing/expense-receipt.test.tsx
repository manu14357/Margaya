import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpenseFormDialog } from "./expense-form-dialog";
import { isReceiptFile } from "./expense-receipt-dialog";

const m = vi.hoisted(() => ({
  create: vi.fn(),
  attach: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/mutations/costing/use-costing-mutations", () => ({
  useCreateExpense: () => ({ mutateAsync: m.create, isPending: false }),
  useAttachReceipt: () => ({ mutate: m.attach, isPending: false }),
}));
vi.mock("@/hooks/queries/costing/use-costing", () => ({
  useCostingSettings: () => ({
    data: { currency: "USD", defaultBillable: false },
  }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/components/app-record/preflight-dialog", () => ({
  usePreflight: () => ({
    run: (send: (warnings: string[]) => Promise<unknown>) => send([]),
    dialogProps: {},
    pending: false,
  }),
  PreflightDialog: () => null,
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(() => {
  m.create.mockReset();
  m.attach.mockReset();
  m.create.mockImplementation(
    async (_input: unknown, options: { onSuccess: (e: unknown) => void }) =>
      options.onSuccess({ id: "exp-1" }),
  );
});
afterEach(cleanup);

const fill = () => {
  render(
    <ExpenseFormDialog
      workspaceId="ws"
      open
      onOpenChange={vi.fn()}
      projectId="p1"
    />,
  );
  fireEvent.change(screen.getByLabelText("costing:expenseForm.what"), {
    target: { value: "Taxi" },
  });
  fireEvent.change(screen.getByLabelText("costing:expenseForm.amount"), {
    target: { value: "24" },
  });
};

describe("expense receipts", () => {
  it("takes a photo or a PDF only", () => {
    expect(isReceiptFile({ type: "image/jpeg" })).toBe(true);
    expect(isReceiptFile({ type: "application/pdf" })).toBe(true);
    expect(isReceiptFile({ type: "text/plain" })).toBe(false);
  });

  it("uploads the chosen receipt once the claim is saved", async () => {
    fill();
    const photo = new File(["x"], "taxi.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("costing:receipt.label"), {
      target: { files: [photo] },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "costing:expenseForm.submit" }),
    );
    await vi.waitFor(() => expect(m.create).toHaveBeenCalled());
    expect(m.attach).toHaveBeenCalledWith(
      { expenseId: "exp-1", file: photo },
      expect.anything(),
    );
  });

  it("refuses another kind of file before saving anything", () => {
    fill();
    fireEvent.change(screen.getByLabelText("costing:receipt.label"), {
      target: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "costing:expenseForm.submit" }),
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "costing:receipt.wrongType",
    );
    expect(m.create).not.toHaveBeenCalled();
  });
});
