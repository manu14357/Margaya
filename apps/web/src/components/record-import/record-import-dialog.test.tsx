import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  RecordImportDialog,
  type RecordImportReport,
} from "./record-import-dialog";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const report = (problems: number): RecordImportReport => ({
  dryRun: true,
  committed: false,
  create: 1,
  update: 0,
  skip: 0,
  created: 0,
  updated: 0,
  ignoredColumns: [],
  problems: Array.from({ length: problems }, () => ({
    row: 2,
    column: "price",
    code: "not_a_number",
    values: {},
    message: "Not a number",
  })),
});

describe("RecordImportDialog", () => {
  it("checks the fixed file, not the old copy, when the same file is chosen again", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(report(1))
      .mockResolvedValue(report(0));
    render(
      <RecordImportDialog
        open
        onOpenChange={() => {}}
        title="Import prices"
        description="d"
        columns="item, price"
        send={send}
        pending={false}
      />,
    );
    const input = screen.getByLabelText<HTMLInputElement>(
      "setupChecklist:import.file",
    );
    const cleared = vi.fn();
    Object.defineProperty(input, "value", {
      get: () => "",
      set: cleared,
      configurable: true,
    });
    const choose = (text: string) => {
      // The browser only fires a change when the chosen file differs from
      // the input's current value, so the click must clear it first.
      fireEvent.click(input);
      Object.defineProperty(input, "files", {
        value: [new File([text], "prices.csv", { type: "text/csv" })],
        configurable: true,
      });
      fireEvent.change(input);
    };
    const check = screen.getByRole("button", {
      name: "setupChecklist:import.check",
    });

    choose("item,price\nP-1,abc");
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.click(check);
    await screen.findByText("setupChecklist:import.problems");

    choose("item,price\nP-1,12.50");
    expect(cleared).toHaveBeenCalledWith("");
    // The old result is gone as soon as a new file is being chosen.
    expect(screen.queryByText("setupChecklist:import.problems")).toBeNull();
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.click(check);
    await waitFor(() =>
      expect(send).toHaveBeenLastCalledWith({
        csv: "item,price\nP-1,12.50",
        dryRun: true,
      }),
    );
    // Import has its own place, so a second press on Check only checks again.
    const run = screen.getByRole("button", {
      name: "setupChecklist:import.run",
    });
    await waitFor(() => expect(run).toBeEnabled());
    expect(check).toBeInTheDocument();
    fireEvent.click(check);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send.mock.calls.every(([input]) => input.dryRun)).toBe(true);
  });
});
