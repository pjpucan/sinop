"""Builds fictional statement files for tests (no real bank data or branding).
Run: python3 tests/fixtures/make_fixtures.py   (needs reportlab and qpdf)"""
import os, subprocess
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

HERE = os.path.dirname(os.path.abspath(__file__))

def pdf(path, rows):
    c = canvas.Canvas(path, pagesize=A4)
    y = 800
    for row in rows:
        for x, text in row:
            c.drawString(x, y, text)
        y -= 18
    c.save()

card_rows = [
    [(40, "SAMPLE BANK CREDIT CARD STATEMENT")],
    [(40, "Statement Date: November 20, 2026"), (330, "Payment Due Date: December 10, 2026")],
    [(40, "Card Number: XXXX-XXXX-XXXX-4417")],
    [(40, "PREVIOUS BALANCE"), (480, "15,000.00")],
    [(40, "Sale Date"), (100, "Post Date"), (170, "Description"), (480, "Amount")],
    [(40, "10/22"), (100, "10/23"), (170, "SM SUPERMARKET MAKATI"), (480, "4,560.25")],
    [(40, "10/25"), (100, "10/26"), (170, "SHELL STA ROSA"), (480, "2,000.00")],
    [(40, "10/28"), (100, "10/28"), (170, "PAYMENT - THANK YOU"), (480, "15,000.00 CR")],
    [(40, "11/02"), (100, "11/03"), (170, "MERCURY DRUG BGC"), (480, "845.50")],
    [(40, "11/05"), (100, "11/05"), (170, "NETFLIX.COM"), (480, "549.00")],
    [(40, "11/10"), (100, "11/11"), (170, "CEBU PACIFIC AIR"), (480, "12,340.00")],
    [(40, "11/12"), (100, "11/12"), (170, "REFUND LAZADA"), (480, "(1,200.00)")],
    [(40, "11/15"), (100, "11/15"), (170, "FINANCE CHARGE"), (480, "350.00")],
    [(40, "TOTAL AMOUNT DUE"), (480, "19,444.75")],
    [(40, "MINIMUM AMOUNT DUE"), (480, "850.00")],
]
plain = os.path.join(HERE, "_card_plain.pdf")
pdf(plain, card_rows)
subprocess.run(["qpdf", "--encrypt", "jun1985", "owner-pass", "256", "--", plain, os.path.join(HERE, "card-statement.pdf")], check=True)
os.remove(plain)

bank_rows = [
    [(40, "SAMPLE BANK SAVINGS ACCOUNT")],
    [(40, "Statement Period: October 21, 2026 to November 20, 2026")],
    [(40, "Beginning Balance"), (470, "50,000.00")],
    [(40, "Date"), (120, "Description"), (380, "Amount"), (470, "Balance")],
    [(40, "11/01/2026"), (120, "ATM WITHDRAWAL SM MEGAMALL"), (380, "5,000.00"), (470, "45,000.00")],
    [(40, "11/03/2026"), (120, "INSTAPAY TRANSFER FROM JUAN"), (380, "10,000.00"), (470, "55,000.00")],
    [(40, "11/15/2026"), (120, "PAYROLL CREDIT ACME CORP"), (380, "35,000.00"), (470, "90,000.00")],
    [(40, "11/16/2026"), (120, "BILLS PAYMENT MERALCO"), (380, "3,620.50"), (470, "86,379.50")],
    [(40, "11/18/2026"), (120, "CREDIT CARD PAYMENT"), (380, "15,000.00"), (470, "71,379.50")],
    [(40, "11/20/2026"), (120, "INTEREST EARNED"), (380, "12.34"), (470, "71,391.84")],
    [(40, "Ending Balance"), (470, "71,391.84")],
]
pdf(os.path.join(HERE, "bank-statement.pdf"), bank_rows)

with open(os.path.join(HERE, "bank-export.csv"), "w") as f:
    f.write('Account Statement,Sample Bank\n')
    f.write('\n')
    f.write('Transaction Date,Description,Debit,Credit,Running Balance\n')
    f.write('11/01/2026,ATM WITHDRAWAL SM MEGAMALL,"5,000.00",,"45,000.00"\n')
    f.write('11/03/2026,INSTAPAY TRANSFER FROM JUAN,,"10,000.00","55,000.00"\n')
    f.write('11/15/2026,"PAYROLL CREDIT, ACME CORP",,"35,000.00","90,000.00"\n')
    f.write('11/16/2026,BILLS PAYMENT MERALCO,"3,620.50",,"86,379.50"\n')
    f.write('11/18/2026,CREDIT CARD PAYMENT,"15,000.00",,"71,379.50"\n')
    f.write('11/19/2026,PUREGOLD SHAW,"2,345.60",,"69,033.90"\n')
    f.write('11/19/2026,PUREGOLD SHAW,"2,345.60",,"66,688.30"\n')
print("fixtures written")
