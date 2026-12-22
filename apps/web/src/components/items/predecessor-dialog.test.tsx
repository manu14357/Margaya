import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ItemDetail } from "@/fetchers/item/item";
import { PredecessorDialog } from "./supersession-section";

const m = vi.hoisted(() => ({ mutateAsync: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/mutations/item/use-item-mutations", () => ({
  useAddPredecessor: () => ({ mutateAsync: m.mutateAsync, isPending: false }),
  useClearSupersession: () => ({ mutate: vi.fn(), isPending: false }),
  useSetSupersession: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/queries/item/use-items", () => ({
  useItemSupersession: () => ({ isPending: true }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./item-search-list", () => ({
  ItemSearchList: ({
    excludeIds,
    onPick,
  }: {
    excludeIds: string[];
    onPick: (item: unknown) => void;
  }) => (
    <button
      type="button"
      data-excluded={excludeIds.join(",")}
      onClick={() =>
        onPick({ id: "old", number: "IT-1", revision: "", name: "Old bolt" })
      }
    >
      pick
    </button>
  ),
}));

describe("adding a replaced item from the successor's page", () => {
  afterEach(cleanup);

  it("saves the older item's supersession with this item as successor", async () => {
    m.mutateAsync.mockResolvedValue({});
    render(
      <PredecessorDialog
        workspaceId="w1"
        item={{ id: "new", number: "IT-2" } as ItemDetail}
        excludeIds={["new", "older"]}
        open
        onOpenChange={vi.fn()}
      />,
    );
    const save = screen.getByText("items:actions.save") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const picker = screen.getByText("pick");
    expect(picker.getAttribute("data-excluded")).toBe("new,older");
    fireEvent.click(picker);
    expect(screen.getByText("Old bolt")).toBeTruthy();
    fireEvent.click(save);
    await vi.waitFor(() => expect(m.mutateAsync).toHaveBeenCalledTimes(1));
    expect(m.mutateAsync.mock.calls[0]?.[0]).toEqual({
      predecessorId: "old",
      body: {
        mode: "consume_first",
        successorItemId: "new",
        discontinuedOn: null,
        effectiveFrom: null,
        note: null,
      },
    });
  });
});
