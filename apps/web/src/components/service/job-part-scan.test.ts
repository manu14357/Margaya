import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

import { pickScannedPart } from "./job-part-dialogs";

const part = (number: string, revision = "") => ({
  number,
  revision,
  id: number,
});

describe("a scanned part code", () => {
  it("takes the part whose number is the code, whatever the case", () => {
    expect(
      pickScannedPart([part("SEAL-10"), part("SEAL-1")], "seal-1")?.id,
    ).toBe("SEAL-1");
  });

  it("reads a number with its revision", () => {
    expect(
      pickScannedPart([part("PUMP", "B"), part("PUMP-2")], "PUMP B")?.id,
    ).toBe("PUMP");
  });

  it("takes the only one found, and none when it isn't clear", () => {
    expect(pickScannedPart([part("GASKET")], "4006381333931")?.id).toBe(
      "GASKET",
    );
    expect(pickScannedPart([part("A"), part("B")], "X")).toBeNull();
    expect(pickScannedPart([], "X")).toBeNull();
  });
});
