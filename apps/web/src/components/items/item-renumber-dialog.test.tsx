import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ItemDetail } from "@/fetchers/item/item";
import { HttpError } from "@/lib/http-error";
import { ItemRenumberDialog } from "./item-renumber-dialog";

const m = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/mutations/item/use-item-mutations", () => ({
  useRenumberItem: () => ({ mutate: m.mutate, isPending: false }),
}));
vi.mock("./item-problems", () => ({
  useItemErrorText: () => (error: Error) => error.message,
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const item = { id: "i1", number: "BR-100" } as ItemDetail;

function open() {
  render(
    <ItemRenumberDialog
      workspaceId="w1"
      item={item}
      open
      onOpenChange={vi.fn()}
    />,
  );
  return {
    input: screen.getByDisplayValue("BR-100") as HTMLInputElement,
    submit: screen.getByText("items:renumber.submit") as HTMLButtonElement,
  };
}

describe("renumbering an item", () => {
  afterEach(() => {
    cleanup();
    m.mutate.mockReset();
  });

  it("sends the trimmed new number and waits for a change", () => {
    const { input, submit } = open();
    expect(submit.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "  BR-200 " } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(m.mutate).toHaveBeenCalledWith("BR-200", expect.any(Object));
  });

  it("says plainly when another item has the number", () => {
    m.mutate.mockImplementation(
      (_number: string, options: { onError: (error: Error) => void }) =>
        options.onError(
          new HttpError(
            409,
            "Another item of this kind already uses this number and revision",
          ),
        ),
    );
    const { input, submit } = open();
    fireEvent.change(input, { target: { value: "BR-200" } });
    fireEvent.click(submit);
    expect(screen.getByText("items:renumber.taken BR-200")).toBeTruthy();
  });
});
