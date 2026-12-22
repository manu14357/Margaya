import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NumberingSettings } from "./numbering-settings";

// Every workspace sequence the API declares with registerSequence().
const API_SEQUENCES = [
  "quality_issue",
  "gauge",
  "maintenance_order",
  "change_request",
  "controlled_document",
  "customer",
  "drawing",
  "supplier_bill",
  "inspection_plan",
  "inspection_lot",
  "inventory_receipt",
  "inventory_shipment",
  "inventory_transfer",
  "inventory_adjustment",
  "inventory_issue",
  "inventory_count",
  "inventory_kanban",
  "item",
  "lot_batch",
  "lot_serial",
  "lot_recall",
  "work_order",
  "work_instruction",
  "operation_batch",
  "material_request",
  "supplier",
  "purchase_order",
  "rfq",
  "supplier_quote",
  "risk",
  "fmea",
  "sales_quote",
  "sales_order",
  "sales_invoice",
  "service_job",
  "service_return",
  "service_contract",
  "supplier_car",
  "supplier_return",
  "tool",
];

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values?.name ? `${key} ${values.name}` : key,
  }),
}));
vi.mock("@/hooks/queries/numbering/use-numbering", () => ({
  useNumberSequences: () => ({
    isLoading: false,
    isError: false,
    data: {
      sequences: API_SEQUENCES.map((key) => ({ key, preview: "X-00001" })),
    },
  }),
}));
vi.mock("@/hooks/mutations/numbering/use-update-number-sequence", () => ({
  useUpdateNumberSequence: () => ({ isPending: false, mutate: vi.fn() }),
}));

describe("NumberingSettings", () => {
  afterEach(cleanup);

  it("names every sequence the API declares instead of showing its key", () => {
    render(<NumberingSettings workspaceId="w1" canManage />);
    for (const key of API_SEQUENCES) {
      expect(screen.queryByText(key)).toBeNull();
    }
    expect(
      screen.getByText("records:numbering.sequences.supplier_car"),
    ).toBeTruthy();
  });
});
