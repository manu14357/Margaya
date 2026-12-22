import type { PosedPart } from "@margaya/file-preview";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InstructionOrderPanel } from "./instruction-order-panel";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const parts: PosedPart[] = [
  { id: "frame", name: "Frame", group: true, depth: 0 },
  { id: "base", name: "Base", group: false, depth: 1 },
  { id: "unit", name: "Motor unit", group: true, depth: 1 },
  { id: "motor", name: "Motor", group: false, depth: 2 },
];
const steps = [
  { id: "s1", title: "Mount the motor unit", partIds: ["unit"] },
  { id: "s2", title: "Bolt the motor", partIds: ["motor"] },
  { id: "s3", title: "Place the base", partIds: ["base"] },
];

afterEach(cleanup);

describe("InstructionOrderPanel", () => {
  it("shows a preview and reorders only when the person uses it", async () => {
    const onUse = vi.fn().mockResolvedValue(undefined);
    render(
      <InstructionOrderPanel
        steps={steps}
        parts={parts}
        ready
        pending={false}
        onUse={onUse}
      />,
    );
    fireEvent.click(
      screen.getByText("production:instructions.model.order.suggest"),
    );
    expect(onUse).not.toHaveBeenCalled();
    const rows = screen.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows[0]).toContain("Place the base");
    expect(rows[1]).toContain("Bolt the motor");
    expect(rows[2]).toContain("Mount the motor unit");

    fireEvent.click(
      screen.getByText("production:instructions.model.order.use"),
    );
    expect(onUse).toHaveBeenCalledWith(["s3", "s2", "s1"]);
  });

  it("drops the preview when the person keeps their order", () => {
    const onUse = vi.fn();
    render(
      <InstructionOrderPanel
        steps={steps}
        parts={parts}
        ready
        pending={false}
        onUse={onUse}
      />,
    );
    fireEvent.click(
      screen.getByText("production:instructions.model.order.suggest"),
    );
    fireEvent.click(
      screen.getByText("production:instructions.model.order.keep"),
    );
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(onUse).not.toHaveBeenCalled();
  });

  it("says so when the steps already follow the model", () => {
    render(
      <InstructionOrderPanel
        steps={[steps[2], steps[1], steps[0]] as typeof steps}
        parts={parts}
        ready
        pending={false}
        onUse={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByText("production:instructions.model.order.suggest"),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "production:instructions.model.order.same",
    );
  });

  it("asks for the model first, and for two modelled steps", () => {
    const { rerender } = render(
      <InstructionOrderPanel
        steps={steps}
        parts={[]}
        ready={false}
        pending={false}
        onUse={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByText("production:instructions.model.order.suggest"),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "production:instructions.model.order.openModel",
    );
    rerender(
      <InstructionOrderPanel
        steps={[steps[0], { id: "s9", title: "Read", partIds: null }]}
        parts={parts}
        ready
        pending={false}
        onUse={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByText("production:instructions.model.order.suggest"),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "production:instructions.model.order.tooFew",
    );
  });
});
