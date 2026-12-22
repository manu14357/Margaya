import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ImportItemsDialog } from "./import-items-dialog";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/mutations/item/use-item-mutations", () => ({
  useImportItems: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/components/ai-people/import-match", () => ({
  ImportMatch: () => null,
}));

describe("ImportItemsDialog", () => {
  it("reads the same file again after it was fixed", async () => {
    render(<ImportItemsDialog workspaceId="ws" open onOpenChange={() => {}} />);
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("no file input");
    const textarea = screen.getByLabelText("items:import.csvLabel");
    // jsdom keeps no real file path, so watch the clear itself.
    const cleared = vi.fn();
    Object.defineProperty(input, "value", {
      get: () => "",
      set: cleared,
      configurable: true,
    });

    const pick = (text: string) => {
      const file = new File([text], "items.csv", { type: "text/csv" });
      Object.defineProperty(input, "files", {
        value: [file],
        configurable: true,
      });
      fireEvent.change(input);
    };

    pick("number,name\nP-1,Bracket");
    await waitFor(() =>
      expect(textarea).toHaveValue("number,name\nP-1,Bracket"),
    );
    // Cleared, so the browser fires a change for the same file next time.
    expect(cleared).toHaveBeenCalledWith("");

    pick("number,name\nP-1,Bracket fixed");
    await waitFor(() =>
      expect(textarea).toHaveValue("number,name\nP-1,Bracket fixed"),
    );
  });
});
