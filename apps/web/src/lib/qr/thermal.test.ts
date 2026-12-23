import { describe, expect, it } from "vitest";
import {
  THERMAL_LABELS,
  type ThermalLabel,
  thermalFile,
  thermalLabel,
  thermalText,
} from "./thermal";

const format = (id: string) => thermalLabel(id) as ThermalLabel;
const url =
  "https://m.example/dashboard/workspace/lS0mHYT2Lp7FD4uSYziweyNqCNdGFXwI/inventory/locations/abcdefghijklmnopqrstuvwx";

describe("label printer files", () => {
  it("keep text from ending a field or starting a command", () => {
    expect(thermalText("A^XZ~JA")).toBe("A_5EXZ_7EJA");
    expect(thermalText("a_b\\c")).toBe("a_5Fb_5C_5Cc");
    expect(thermalText(" two\r\nlines\t")).toBe("two lines");
    expect(thermalText("Schraube ø8 ü")).toBe("Schraube ø8 ü");
  });

  it("hold one label per code, with its copies", () => {
    const file = thermalFile(
      [
        { id: "1", url, title: "Rack A", subtitle: "A-01" },
        { id: "2", url, title: "Evil ^XZ^XA^PQ999" },
      ],
      format("roll-100x50-203"),
      3,
    );
    expect(file.match(/\^XA/g)).toHaveLength(2);
    expect(file.match(/\^XZ/g)).toHaveLength(2);
    expect(file.match(/\^PQ\d+/g)).toEqual(["^PQ3", "^PQ3"]);
    expect(file).toContain("^FDA-01^FS");
    expect(file).toContain(`^FDMA,${url}^FS`);
  });

  it("fit the code and the text on every size", () => {
    for (const label of THERMAL_LABELS) {
      const file = thermalFile(
        [{ id: "1", url, title: "Rack A", subtitle: "A-01" }],
        label,
      );
      const width = Number(/\^PW(\d+)/.exec(file)?.[1]);
      for (const [, x, textWidth] of file.matchAll(
        /\^FO(\d+),\d+\^A0N,\d+,\d+\^FB(\d+),/g,
      )) {
        expect(Number(textWidth), label.id).toBeGreaterThan(width / 4);
        expect(Number(x) + Number(textWidth), label.id).toBeLessThanOrEqual(
          width,
        );
      }
    }
  });
});
