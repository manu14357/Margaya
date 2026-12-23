import { describe, expect, it } from "vitest";
import {
  GROUP_SEPARATOR as GS,
  gs1CheckDigit,
  gs1Date,
  gs1ElementString,
  hasValidCheckDigit,
  normalizeGtin,
  parseGs1,
} from "../../../apps/api/src/scan/gs1";

// Reading GS1 codes: the forms a scanner sends and a person types, the
// check digits, the dates and every way a code is refused.

const TODAY = new Date("2026-12-22T12:00:00Z");
const GTIN = "09501101530003";
const SSCC = "106141411234567897";

describe("check digits", () => {
  it("computes the GS1 mod 10 digit", () => {
    expect(gs1CheckDigit("0950110153000")).toBe(3);
    expect(gs1CheckDigit("10614141123456789")).toBe(7);
    expect(hasValidCheckDigit(GTIN)).toBe(true);
    expect(hasValidCheckDigit(SSCC)).toBe(true);
    expect(hasValidCheckDigit("09501101530004")).toBe(false);
    expect(hasValidCheckDigit("12a4")).toBe(false);
  });

  it("normalizes GTIN-8, -12, -13 and -14 to 14 digits", () => {
    expect(normalizeGtin("96385074")).toBe("00000096385074");
    expect(normalizeGtin("036000291452")).toBe("00036000291452");
    expect(normalizeGtin("4006381333931")).toBe("04006381333931");
    expect(normalizeGtin(` ${GTIN} `)).toBe(GTIN);
    expect(normalizeGtin("4006381333932")).toBeNull();
    expect(normalizeGtin("12345")).toBeNull();
    expect(normalizeGtin("ABCDEFGHIJKLM")).toBeNull();
  });
});

describe("dates", () => {
  it("reads YYMMDD with the century nearest today", () => {
    expect(gs1Date("271231", TODAY)).toBe("2027-12-31");
    // 50 years ahead still counts forward, 51 goes back a century.
    expect(gs1Date("760101", TODAY)).toBe("2076-01-01");
    expect(gs1Date("770101", TODAY)).toBe("1977-01-01");
    expect(gs1Date("980615", TODAY)).toBe("1998-06-15");
  });

  it("reads day 00 as the last day of the month, leap years too", () => {
    expect(gs1Date("280200", TODAY)).toBe("2028-02-29");
    expect(gs1Date("270200", TODAY)).toBe("2027-02-28");
    expect(gs1Date("270400", TODAY)).toBe("2027-04-30");
  });

  it("refuses what is no date", () => {
    expect(gs1Date("271301", TODAY)).toBeNull();
    expect(gs1Date("270231", TODAY)).toBeNull();
    expect(gs1Date("2712", TODAY)).toBeNull();
    expect(gs1Date("27123A", TODAY)).toBeNull();
  });
});

describe("parsing", () => {
  it("reads what a scanner sends: symbology prefix and group separators", () => {
    const data = parseGs1(
      `]d201${GTIN}17271231` + `10AB-12${GS}21SN0001`,
      TODAY,
    );
    expect(data).toMatchObject({
      gtin: GTIN,
      expiresOn: "2027-12-31",
      batch: "AB-12",
      serial: "SN0001",
    });
    expect(data?.elements.map((element) => element.ai)).toEqual([
      "01",
      "17",
      "10",
      "21",
    ]);
  });

  it("reads a code without prefix when it has a separator", () => {
    expect(parseGs1(`10LOT7${GS}01${GTIN}`, TODAY)).toMatchObject({
      batch: "LOT7",
      gtin: GTIN,
    });
  });

  it("reads the written form with brackets", () => {
    expect(parseGs1(`(01)${GTIN}(17)280200(10)B 12(21)7`, TODAY)).toMatchObject(
      {
        gtin: GTIN,
        expiresOn: "2028-02-29",
        batch: "B 12",
        serial: "7",
      },
    );
    expect(parseGs1(`(00)${SSCC}`, TODAY)?.sscc).toBe(SSCC);
  });

  it("reads digits only when they start with a right SSCC or GTIN", () => {
    expect(parseGs1(`00${SSCC}`, TODAY)?.sscc).toBe(SSCC);
    expect(parseGs1(`01${GTIN}17271231`, TODAY)).toMatchObject({
      gtin: GTIN,
      expiresOn: "2027-12-31",
    });
    // A variable field may end such a code.
    expect(parseGs1(`01${GTIN}1012345`, TODAY)?.batch).toBe("12345");
    // Plain numbers are no GS1 code.
    expect(parseGs1("0109501101530004", TODAY)).toBeNull();
    expect(parseGs1("1012345", TODAY)).toBeNull();
    expect(parseGs1("4711", TODAY)).toBeNull();
  });

  it("reads other dates, counts and the GTIN of contents", () => {
    expect(
      parseGs1(`]C102${GTIN}11261201132612021527010137000040`, TODAY),
    ).toMatchObject({
      contentGtin: GTIN,
      producedOn: "2026-12-01",
      packedOn: "2026-12-02",
      bestBefore: "2027-01-01",
      count: "40",
    });
  });

  it("keeps the AIs it does not know in the written form only", () => {
    const data = parseGs1(`(01)${GTIN}(3103)000750(10)X1`, TODAY);
    expect(data).toMatchObject({ gtin: GTIN, batch: "X1" });
    // Without brackets the length of an unknown AI can't be known.
    expect(parseGs1(`]d201${GTIN}3103000750`, TODAY)).toBeNull();
  });

  it("refuses broken codes", () => {
    // Wrong check digits.
    expect(parseGs1(`]d201${GTIN.slice(0, -1)}4`, TODAY)).toBeNull();
    expect(parseGs1(`(00)${SSCC.slice(0, -1)}0`, TODAY)).toBeNull();
    // A bad date, a short fixed field, a batch over 20 characters.
    expect(parseGs1(`]d201${GTIN}17271340`, TODAY)).toBeNull();
    expect(parseGs1("]d20109501101", TODAY)).toBeNull();
    expect(parseGs1(`]d210${"X".repeat(21)}`, TODAY)).toBeNull();
    // An empty variable field, other symbologies, text and links.
    expect(parseGs1(`]d210${GS}01${GTIN}`, TODAY)).toBeNull();
    expect(parseGs1(`]A0${GTIN}`, TODAY)).toBeNull();
    expect(parseGs1("WEB-12", TODAY)).toBeNull();
    expect(parseGs1("https://example.test/x", TODAY)).toBeNull();
    expect(parseGs1("", TODAY)).toBeNull();
    expect(parseGs1("(01)", TODAY)).toBeNull();
    expect(parseGs1("(01)123(1", TODAY)).toBeNull();
  });

  it("trims what wedge scanners add around a code", () => {
    expect(parseGs1(`\r\n]d201${GTIN}\r\n`, TODAY)?.gtin).toBe(GTIN);
  });
});

describe("element strings", () => {
  it("puts fixed fields first and ends variable ones with a separator", () => {
    expect(
      gs1ElementString([
        { ai: "10", value: "L1" },
        { ai: "01", value: GTIN },
        { ai: "21", value: "S9" },
        { ai: "17", value: "271231" },
      ]),
    ).toBe(`01${GTIN}17271231` + `10L1${GS}21S9`);
  });

  it("reads back what it writes", () => {
    const text = gs1ElementString([
      { ai: "01", value: GTIN },
      { ai: "10", value: "L1" },
      { ai: "21", value: "S9" },
    ]);
    expect(parseGs1(`]d2${text}`, TODAY)).toMatchObject({
      gtin: GTIN,
      batch: "L1",
      serial: "S9",
    });
  });
});
