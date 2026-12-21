// SSCC-style numbers for handling units: 18 digits, the extension digit 0,
// the company prefix, a serial and a GS1 mod-10 check digit.

export const DEFAULT_COMPANY_PREFIX = "0000000";
export const COMPANY_PREFIX_PATTERN = /^\d{6,12}$/;

/** The GS1 check digit of a string of digits: weights 3 and 1 from the right. */
export function gs1CheckDigit(digits: string): string {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const digit = Number(digits[digits.length - 1 - index]);
    sum += digit * (index % 2 === 0 ? 3 : 1);
  }
  return String((10 - (sum % 10)) % 10);
}

/** How many serials a prefix leaves room for. */
export function serialCapacity(prefix: string | null): number {
  return 10 ** (16 - (prefix ?? DEFAULT_COMPANY_PREFIX).length);
}

/** The 18-digit number of serial `serial` under `prefix`. */
export function buildSscc(prefix: string | null, serial: number): string {
  const company = prefix ?? DEFAULT_COMPANY_PREFIX;
  if (!COMPANY_PREFIX_PATTERN.test(company)) {
    throw new Error("A company prefix has 6 to 12 digits");
  }
  if (!Number.isInteger(serial) || serial < 1) {
    throw new Error("A serial is a whole number above zero");
  }
  if (serial >= serialCapacity(company)) {
    throw new Error("Every serial of this company prefix is used");
  }
  const body = `0${company}${String(serial).padStart(16 - company.length, "0")}`;
  return `${body}${gs1CheckDigit(body)}`;
}

/** Whether an 18-digit string carries a right check digit. */
export function isValidSscc(value: string): boolean {
  return (
    /^\d{18}$/.test(value) &&
    gs1CheckDigit(value.slice(0, 17)) === value.slice(17)
  );
}
