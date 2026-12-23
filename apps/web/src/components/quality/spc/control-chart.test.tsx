import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ControlChart, type ControlChartPoint } from "./control-chart";
import {
  capabilityLevel,
  controlDomain,
  domainTicks,
  readingDecimals,
  stepPath,
} from "./control-layout";

vi.setConfig({ testTimeout: 15_000 });
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

describe("control layout", () => {
  it("puts ticks around the data, not from zero", () => {
    expect(domainTicks(9.93, 10.07)).toEqual([9.9, 9.95, 10, 10.05, 10.1]);
    expect(domainTicks(-3, 3)).toEqual([-4, -2, 0, 2, 4]);
    expect(domainTicks(5, 5)).toEqual([5]);
  });

  it("covers points, limits and the mean, with air for a flat line", () => {
    expect(controlDomain([{ value: 12, lower: 9, upper: 11 }], 10)).toEqual([
      9, 12,
    ]);
    expect(controlDomain([{ value: 10, lower: 10, upper: 10 }], 10)).toEqual([
      9.9, 10.1,
    ]);
    expect(controlDomain([{ value: null, lower: 0, upper: 0 }], 0)).toEqual([
      -1, 1,
    ]);
  });

  it("shows enough decimals for the spread", () => {
    expect(readingDecimals(0.02)).toBe(3);
    expect(readingDecimals(12)).toBe(0);
    expect(readingDecimals(0)).toBe(4);
    expect(readingDecimals(1e-9)).toBe(6);
  });

  it("steps a limit halfway between points", () => {
    const path = stepPath(
      [1, 2],
      (index) => index * 10,
      (value) => value,
      [-5, 15],
    );
    expect(path).toBe("M-5,1 L5,1 L5,2 L15,2");
  });

  it("names a Cpk", () => {
    expect([1.33, 1, 0.99, -0.2].map(capabilityLevel)).toEqual([
      "capable",
      "marginal",
      "poor",
      "poor",
    ]);
  });
});

const point = (
  key: string,
  value: number | null,
  signal: ControlChartPoint["signal"] = null,
): ControlChartPoint => ({
  key,
  label: key,
  detail: "Dec 1",
  value,
  lower: 9,
  upper: 11,
  signal,
  signalText: signal ? `why ${signal}` : null,
});

describe("ControlChart", () => {
  it("marks signals by shape and says why when pointed at", () => {
    const { container } = render(
      <ControlChart
        points={[
          point("L1", null),
          point("L2", 12, "outside"),
          point("L3", 10.5, "run"),
        ]}
        center={10}
        valueLabel="Mean of the lot"
        centerLabel="Mean"
        format={(value) => value.toFixed(1)}
        ariaLabel="Diameter"
      />,
    );
    expect(
      container.querySelectorAll('[data-control-signal="outside"]'),
    ).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-control-signal="run"]'),
    ).toHaveLength(1);
    expect(container.querySelectorAll("[data-control-limit]")).toHaveLength(2);

    const chart = screen.getByRole("img", { name: "Diameter" });
    fireEvent.keyDown(chart, { key: "End" });
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    const said = screen.getByRole("status").textContent;
    expect(said).toContain("L2 · Dec 1");
    expect(said).toContain("12.0");
    expect(said).toContain("why outside");
    // The first reading has no range of its own.
    fireEvent.keyDown(chart, { key: "Home" });
    expect(screen.getByRole("status").textContent).toContain("–");
    fireEvent.keyDown(chart, { key: "Escape" });
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("draws nothing without points", () => {
    const { container } = render(
      <ControlChart
        points={[]}
        center={0}
        valueLabel="v"
        centerLabel="m"
        format={String}
        ariaLabel="Empty"
      />,
    );
    expect(container.innerHTML).toBe("");
  });
});
