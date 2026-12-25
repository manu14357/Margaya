import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApplyResult } from "@/fetchers/planning/planning";
import { useMadeOrders } from "./planning-ui";

const m = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => m.navigate }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

const order = (number: string, type: "work_order" | "purchase_order") => ({
  order: { id: `id-${number}`, number, type },
});
const read = (results: Pick<ApplyResult, "order">[]) =>
  renderHook(() => useMadeOrders("w1")).result.current(results);

describe("the toast after planning made orders", () => {
  it("names the order and opens it when there is one", () => {
    const one = read([order("PO-1", "purchase_order"), { order: null }]);
    expect(one?.description).toBe("PO-1");
    one?.action?.onClick();
    expect(m.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
        params: { workspaceId: "w1", orderId: "id-PO-1" },
      }),
    );
  });

  it("opens the one purchase order two suggestions went on", () => {
    const line = order("PO-1", "purchase_order");
    expect(read([line, line])?.action).toBeDefined();
  });

  it("only names several, each once, and says nothing about none", () => {
    const several = read([
      order("WO-1", "work_order"),
      order("PO-1", "purchase_order"),
      order("PO-1", "purchase_order"),
    ]);
    expect(several?.description).toBe("WO-1, PO-1");
    expect(several?.action).toBeUndefined();
    expect(read([{ order: null }])).toBeUndefined();
  });
});
