import { describe, expect, it } from "vitest";
import { formatMoney, moneyParts } from "./money";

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
