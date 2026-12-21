import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { OrderFlow } from "./order-flow";

const m = vi.hoisted(() => ({ outside: [] as unknown[] }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("@/hooks/queries/production/use-extras", () => ({
  useOrderExtras: () => ({ data: { outside: m.outside, partScraps: [] } }),
}));

afterEach(cleanup);

const operation = (id: string, name: string) => ({
  id,
  name,
  status: "ready",
  dependsOn: [],
  reworkOfId: null,
  goodQuantity: "0",
  targetQuantity: "4",
});
const card = (name: string) =>
  within(screen.getByText(name).closest("a") as HTMLElement);

it("says which operation a supplier has, and which came back", () => {
  const away = (operationId: string, status: string, supplierName: string) => ({
    operationId,
    status,
    supplierName,
  });
  m.outside = [
    away("cut", "cancelled", "Old Platers"),
    away("cut", "ordered", "P Platers"),
    away("weld", "received", "P Welders"),
    away("paint", "cancelled", "P Painters"),
  ];
  render(
    <OrderFlow
      workspaceId="w1"
      order={
        {
          id: "wo1",
          operations: [
            operation("cut", "Cut"),
            operation("weld", "Weld"),
            operation("paint", "Paint"),
          ],
        } as unknown as WorkOrder
      }
    />,
  );
  expect(
    card("Cut").getByText("production:extras.outside.status.ordered"),
  ).toBeInTheDocument();
  expect(card("Cut").getByText("P Platers")).toBeInTheDocument();
  expect(
    card("Weld").getByText("production:extras.outside.status.received"),
  ).toBeInTheDocument();
  expect(card("Paint").queryByText(/outside.status/)).toBeNull();
  expect(screen.queryByText("Old Platers")).toBeNull();
});
