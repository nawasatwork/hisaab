import { describe, expect, it } from "vitest";
import { formatMoney, moneyParts, paisaToInput, parseMoney } from "./money";

describe("formatMoney", () => {
  it("formats whole rupees with thousands grouping", () => {
    expect(formatMoney(845_000)).toBe("Rs 8,450");
    expect(formatMoney(125_000_000)).toBe("Rs 1,250,000");
    expect(formatMoney(0)).toBe("Rs 0");
  });

  it("shows paisa only when non-zero by default", () => {
    expect(formatMoney(125_050)).toBe("Rs 1,250.50");
    expect(formatMoney(125_005)).toBe("Rs 1,250.05");
    expect(formatMoney(125_000, { paisa: "always" })).toBe("Rs 1,250.00");
    expect(formatMoney(125_099, { paisa: "never" })).toBe("Rs 1,250");
  });

  it("uses a real minus sign for negatives and optional plus for positives", () => {
    expect(formatMoney(-30_000)).toBe("\u2212Rs 300");
    expect(formatMoney(260_000, { signed: true })).toBe("+Rs 2,600");
    expect(formatMoney(0, { signed: true })).toBe("Rs 0");
  });

  it("can omit the currency label", () => {
    expect(formatMoney(418_000, { currency: false })).toBe("4,180");
  });

  it("supports Urdu (Eastern Arabic-Indic) numerals", () => {
    expect(formatMoney(418_000, { numerals: "arabext", currency: false })).toBe("۴٬۱۸۰");
    expect(formatMoney(418_050, { numerals: "arabext", currency: false })).toBe("۴٬۱۸۰٫۵۰");
  });

  it("handles the largest safe amount without losing precision", () => {
    const max = Number.MAX_SAFE_INTEGER; // 9,007,199,254,740,991 paisa
    expect(formatMoney(max)).toBe("Rs 90,071,992,547,409.91");
  });

  it("rejects anything that isn't an integer number of paisa", () => {
    expect(() => formatMoney(12.5)).toThrow(TypeError);
    expect(() => formatMoney(Number.NaN)).toThrow(TypeError);
    expect(() => formatMoney(Number.MAX_SAFE_INTEGER + 1)).toThrow(TypeError);
  });
});

describe("moneyParts", () => {
  it("splits sign, currency, rupees and paisa", () => {
    expect(moneyParts(-125_050)).toEqual({
      sign: "\u2212",
      currency: "Rs",
      rupees: "1,250",
      paisa: ".50",
    });
  });
});

describe("currencies", () => {
  it("labels amounts with the group's currency", () => {
    expect(formatMoney(125_050, { code: "USD" })).toBe("$ 1,250.50");
    expect(formatMoney(-500, { code: "AED" })).toBe("−AED 5");
    expect(formatMoney(500)).toBe("Rs 5");
  });
});

describe("parseMoney", () => {
  it("parses rupees and paisa without floating point", () => {
    expect(parseMoney("1,250")).toBe(125_000);
    expect(parseMoney("99.5")).toBe(9_950);
    expect(parseMoney("0.05")).toBe(5);
    expect(parseMoney("Rs 1,000.10")).toBe(100_010);
    expect(parseMoney("۱۲۵٫۵۰")).toBe(12_550);
    // 0.1 + 0.2 style traps: exact.
    expect(parseMoney("0.29")).toBe(29);
    expect(parseMoney("1234567.89")).toBe(123_456_789);
  });

  it("refuses what isn't a positive amount with at most 2 decimals", () => {
    for (const bad of ["", "0", "0.00", "-5", "1.005", "abc", "1.2.3", "1e5", "Infinity"]) {
      expect(parseMoney(bad), bad).toBeNull();
    }
  });

  it("round-trips through paisaToInput", () => {
    for (const paisa of [1, 5, 99, 100, 12_345, 100_000_000]) {
      expect(parseMoney(paisaToInput(paisa))).toBe(paisa);
    }
  });
});
