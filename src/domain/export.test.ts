import { describe, expect, it } from "vitest";
import { csvCell, csvFileName, decimal, exportJson, groupCsv, type GroupData } from "./export";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

const group: GroupData = {
  id: "g1",
  name: "Flat 4B",
  currency: "PKR",
  members: [
    { id: A, displayName: "Ayesha", isMe: true, isGhost: false, hasLeft: false },
    { id: B, displayName: "Bilal, Jr.", isMe: false, isGhost: true, hasLeft: false },
  ],
  expenses: [
    {
      id: "e2",
      version: 1,
      description: '=HYPERLINK("http://evil")',
      amount: 1001,
      payerId: B,
      splitType: "equal",
      spentOn: "2026-12-21",
      deleted: false,
      splits: [
        { memberId: A, amount: 501, weight: 1 },
        { memberId: B, amount: 500, weight: 1 },
      ],
      createdAt: "2026-12-21T10:00:00Z",
    },
    {
      id: "e1",
      version: 2,
      description: 'Chai, "special"',
      amount: 30000,
      payerId: A,
      splitType: "equal",
      spentOn: "2026-12-20",
      deleted: false,
      splits: [
        { memberId: A, amount: 15000, weight: 1 },
        { memberId: B, amount: 15000, weight: 1 },
      ],
      createdAt: "2026-12-20T10:00:00Z",
    },
    {
      id: "e3",
      version: 2,
      description: "Deleted one",
      amount: 500,
      payerId: A,
      splitType: "equal",
      spentOn: "2026-12-19",
      deleted: true,
      splits: [{ memberId: A, amount: 500, weight: 1 }],
      createdAt: "2026-12-19T10:00:00Z",
    },
  ],
  payments: [
    {
      id: "p1",
      version: 1,
      fromId: B,
      toId: A,
      amount: 14499,
      settledOn: "2026-12-22",
      method: "cash",
      note: null,
      deleted: false,
      createdAt: "2026-12-22T10:00:00Z",
    },
  ],
};

describe("amounts", () => {
  it("are exact decimals from paisa", () => {
    expect(decimal(150050)).toBe("1500.50");
    expect(decimal(5)).toBe("0.05");
    expect(decimal(-1001)).toBe("-10.01");
    expect(decimal(0)).toBe("0.00");
  });
});

describe("CSV", () => {
  it("lists expenses and payments in date order, without deleted ones, with your share", () => {
    const lines = groupCsv(group)
      .replace(/^\uFEFF/, "")
      .trimEnd()
      .split("\r\n");
    expect(lines).toEqual([
      "date,type,description,amount,currency,paid_by,paid_to,your_share",
      '2026-12-20,expense,"Chai, ""special""",300.00,PKR,Ayesha,,150.00',
      `2026-12-21,expense,"'=HYPERLINK(""http://evil"")",10.01,PKR,"Bilal, Jr.",,5.01`,
      '2026-12-22,payment,,144.99,PKR,"Bilal, Jr.",Ayesha,',
    ]);
  });

  it("never lets a cell start a spreadsheet formula", () => {
    for (const evil of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1"]) {
      expect(csvCell(evil).replace(/^"/, "")).toMatch(/^'/);
    }
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
  });

  it("starts with a byte-order mark, so Excel reads Urdu names right", () => {
    expect(groupCsv(group).startsWith("\uFEFF")).toBe(true);
  });

  it("names the file safely", () => {
    expect(csvFileName("Flat 4B")).toBe("hisaab-flat-4b.csv");
    expect(csvFileName("../../etc/passwd")).toBe("hisaab-etc-passwd.csv");
    expect(csvFileName("حساب")).toBe("hisaab-group.csv");
  });
});

describe("JSON", () => {
  it("has everything, with names and exact amounts, including deleted records", () => {
    const out = exportJson({ name: "Ayesha", email: "a@example.test" }, [group], new Date(0));
    expect(out.format).toBe("hisaab-export-v1");
    const g = out.groups[0]!;
    expect(g.members[0]).toEqual({
      id: A,
      name: "Ayesha",
      you: true,
      hasAccount: true,
      left: false,
    });
    expect(g.expenses).toHaveLength(3);
    expect(g.expenses.find((e) => e.id === "e3")?.deleted).toBe(true);
    expect(g.payments[0]).toMatchObject({
      from: "Bilal, Jr.",
      to: "Ayesha",
      amountPaisa: 14499,
      amount: "144.99",
    });
    const shares = g.expenses[0]!.shares.reduce((sum, s) => sum + s.amountPaisa, 0);
    expect(shares).toBe(g.expenses[0]!.amountPaisa);
  });
});
