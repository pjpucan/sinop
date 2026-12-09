import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseAmount, parseCsvStatement, parseDate, parsePdfLines, statementContext } from "@/lib/statements";
import { pdfToLines, PdfPasswordError } from "@/lib/pdf-text";

const fx = (f: string) => path.join(import.meta.dirname, "fixtures", f);

describe("dates and amounts", () => {
  it("reads common date formats", () => {
    expect(parseDate("11/05/2026")).toBe("2026-11-05");
    expect(parseDate("11/05/26")).toBe("2026-11-05");
    expect(parseDate("25/11/2026")).toBe("2026-11-25"); // DD/MM when the first number can't be a month
    expect(parseDate("2026-11-05")).toBe("2026-11-05");
    expect(parseDate("Nov 5, 2026")).toBe("2026-11-05");
    expect(parseDate("05 Nov 2026")).toBe("2026-11-05");
    expect(parseDate("05-NOV-26")).toBe("2026-11-05");
    expect(parseDate("11/02", { year: 2026, month: 11 })).toBe("2026-11-02");
    expect(parseDate("12/28", { year: 2027, month: 1 })).toBe("2026-12-28"); // December charge on a January statement
    expect(parseDate("02/30/2026")).toBeNull();
  });

  it("reads amounts with credit markers", () => {
    expect(parseAmount("1,234.56")).toBe(123456);
    expect(parseAmount("15,000.00 CR")).toBe(-1500000);
    expect(parseAmount("(1,200.00)")).toBe(-120000);
    expect(parseAmount("-549.00")).toBe(-54900);
    expect(parseAmount("PHP 12.34")).toBe(1234);
    expect(parseAmount("abc")).toBeNull();
  });
});

describe("CSV statements", () => {
  it("reads a bank export with debit and credit columns", () => {
    const rows = parseCsvStatement(fs.readFileSync(fx("bank-export.csv"), "utf8"), "bank");
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual({ date: "2026-11-01", description: "ATM WITHDRAWAL SM MEGAMALL", amountCentavos: 500000, direction: "out" });
    expect(rows[2]).toMatchObject({ description: "PAYROLL CREDIT, ACME CORP", amountCentavos: 3500000, direction: "in" });
  });

  it("reads a single signed amount column", () => {
    const csv = "Date,Description,Amount\n2026-11-02,GCASH CASH IN,1500.00\n2026-11-03,7-ELEVEN,-89.00\n";
    expect(parseCsvStatement(csv, "bank").map((r) => r.direction)).toEqual(["in", "out"]);
    const card = "Transaction Date,Merchant,Amount\n11/02/2026,JOLLIBEE,450.00\n11/05/2026,PAYMENT,-5000.00\n";
    expect(parseCsvStatement(card, "card").map((r) => r.direction)).toEqual(["out", "in"]);
  });

  it("explains when columns are missing", () => {
    expect(() => parseCsvStatement("foo,bar\n1,2\n", "bank")).toThrow(/column headers/);
  });
});

describe("PDF statements", () => {
  it("asks for the password of a protected card statement, then reads it", async () => {
    const data = new Uint8Array(fs.readFileSync(fx("card-statement.pdf")));
    await expect(pdfToLines(data.slice())).rejects.toBeInstanceOf(PdfPasswordError);
    await expect(pdfToLines(data.slice(), "wrong")).rejects.toMatchObject({ reason: "wrong" });
    const lines = await pdfToLines(data.slice(), "jun1985");
    expect(statementContext(lines)).toEqual({ year: 2026, month: 11 });
    const rows = parsePdfLines(lines, "card");
    expect(rows.map((r) => r.description)).toEqual([
      "SM SUPERMARKET MAKATI",
      "SHELL STA ROSA",
      "PAYMENT - THANK YOU",
      "MERCURY DRUG BGC",
      "NETFLIX.COM",
      "CEBU PACIFIC AIR",
      "REFUND LAZADA",
      "FINANCE CHARGE",
    ]);
    expect(rows[0]).toEqual({ date: "2026-10-22", description: "SM SUPERMARKET MAKATI", amountCentavos: 456025, direction: "out" });
    expect(rows[2]).toMatchObject({ amountCentavos: 1500000, direction: "in" });
    expect(rows[6]).toMatchObject({ amountCentavos: 120000, direction: "in" });
  });

  it("uses the running balance to tell deposits from withdrawals", async () => {
    const lines = await pdfToLines(new Uint8Array(fs.readFileSync(fx("bank-statement.pdf"))));
    const rows = parsePdfLines(lines, "bank");
    expect(rows.map((r) => [r.description, r.amountCentavos, r.direction])).toEqual([
      ["ATM WITHDRAWAL SM MEGAMALL", 500000, "out"],
      ["INSTAPAY TRANSFER FROM JUAN", 1000000, "in"],
      ["PAYROLL CREDIT ACME CORP", 3500000, "in"],
      ["BILLS PAYMENT MERALCO", 362050, "out"],
      ["CREDIT CARD PAYMENT", 1500000, "out"],
      ["INTEREST EARNED", 1234, "in"],
    ]);
  });
});
