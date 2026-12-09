# Sinop

**Smart with money, as a family.**

Sinop is a family money app for Filipino households and OFW families. Track income, remittances,
bills, credit cards, budgets and savings goals in one shared plan. Import bank and card statements,
get push and email reminders 5 days before bills are due, and see a monthly report of where the
money went.

*Sinop* comes from *masinop*: careful, thrifty and orderly with what you have.

The UI is in English; expenses can be typed in English or Taglish ("1,200 electricity",
"350 gamot ni Lola"). Every income is split automatically into buckets (needs and bills,
emergency fund, savings), and family members can ask for extra money with a reason that is
checked against the plan.

## What works in this first version

| Feature | Where |
| --- | --- |
| Sign up, log in, create a family plan or join with an invite code | `/signup`, `/onboarding` |
| Roles: sender (OFW), manager (handles money at home), member | `src/db/schema.ts` |
| Three buckets with a % split and optional targets | `/app/plan` |
| Record income manually, or paste the SMS/receipt text and let it fill in the amount, currency, rate, channel and reference | `/app/income` |
| Auto-split of each income into the buckets (exact to the centavo) | `src/lib/money.ts` |
| Log expenses in plain English or Taglish ("1,200 electricity", "350 gamot ni Lola") | `/app/expenses` |
| Requests for extra money with a plan check (fits / tight / over), frequent-request and scam-sign warnings; approve or decline with a note. Approved requests are paid from the buckets the advice named | `/app/requests` |
| Weekly summary | `/app/summary` |
| Facebook Messenger bot: link with a code, log expenses, check balances | `/api/messenger`, `src/lib/bot.ts` |
| Income by type: salary, remittance (padala), business, other | `/app/income` |
| Recurring bills (monthly, quarterly, yearly) with due dates, overdue / due-soon status, one-tap "paid" that records the expense, and undo | `/app/bills`, `src/lib/bills.ts` |
| Monthly budget per category, with "watch" (80%+ or ahead of the month's pace) and "over" alerts | `/app/budget`, `src/lib/budgets.ts` |
| Named savings goals funded from the savings bucket, with progress and the monthly amount needed to hit a target date | `/app/goals`, `src/lib/goals.ts` |
| 26 ready-made goals in 8 groups, each with a suggested amount and date: safety nets (emergency, calamity, medical), health (check-ups, vitamins, dental), insurance (life/health, car, home), car (maintenance, LTO registration, second-hand car, brand-new car), home, travel, family occasions, and long-term (retirement, college, business, investments). The emergency fund target is 6 months of the family's own average spending | `/app/goals`, `src/lib/goal-templates.ts` |
| 19 budget categories, including car maintenance, check-ups and vitamins, insurance, travel, kids and baby, household supplies and personal care, picked automatically from typed text | `src/lib/config.ts`, `src/ai/rules.ts` |
| Accounts: bank, e-wallet, credit card, cash. Pick "Paid with" / "Received in" on any entry | `/app/accounts`, `src/lib/accounts.ts` |
| Credit cards: purchases count as spending when charged; paying the card is a transfer, so nothing is counted twice. Each card shows what's owed, limit used and due day; card dues appear on Home, Bills and the report | `/app/accounts` |
| Statement import: CSV or PDF (including password-protected card e-statements, password used once and never saved). Detects dates, amounts, debit/credit or running-balance columns, card payments, refunds and fees; picks categories from merchant names; flags lines already imported; everything is reviewed before saving | `/app/import`, `src/lib/statements.ts`, `src/lib/pdf-text.ts`, `src/lib/import.ts` |
| Reminders for bills and credit cards: **5 days before**, on the due date, and the day after if unpaid. Sent once each, by **push notification** (phone lock screen, even with the app closed) and/or **email**. Each member picks channels and bill/card reminders | `/app/reminders`, `src/lib/reminders.ts`, `src/lib/notify.ts`, `public/sw.js` |
| Monthly report: income, spending, net, savings rate, 6-month trend, spending vs budget by category, bills, goals, top expenses, plain-English insights | `/app/report`, `src/lib/report.ts` |
| CSV export of a month's income and expenses (opens in Excel or Google Sheets) | `/app/report/export?month=YYYY-MM` |
| All months follow Philippine time (UTC+8) | `src/lib/money.ts` |
| Installable on phones (PWA manifest) | `public/manifest.webmanifest` |

## The AI layer

All "smart" features go through one interface, `AiProvider` in `src/ai/types.ts`.
Right now `AI_PROVIDER=rules` uses a built-in rule-based version (`src/ai/rules.ts`)
that needs no API key. Reading receipt photos and voice notes returns "not supported
yet" until a real provider is added.

To plug in a real model, add `src/ai/<provider>.ts` implementing `AiProvider`,
register it in `src/ai/index.ts`, and set `AI_PROVIDER` plus its API key.

## Run it locally

```bash
npm install
cp .env.example .env.local   # optional; defaults work for local dev
npm run dev                  # http://localhost:3000
```

With `DATABASE_URL` empty, the app uses an embedded Postgres (PGlite) stored in
`./.data/pglite` and runs migrations automatically. Nothing else to install.

## Tests

```bash
npm test          # money math, text parsing, request advice, DB flows, Messenger bot
npm run typecheck
```

## Deploy (Supabase + Vercel)

1. Create a Supabase project. Copy the Postgres connection string (Project Settings > Database; the transaction pooler URL works).
2. Run migrations against it: `DATABASE_URL="postgres://..." npm run db:migrate`.
3. Deploy to Vercel. Set `DATABASE_URL`, `SESSION_SECRET` (long random string) and `AI_PROVIDER=rules`.
4. Optional Messenger bot: create a Meta app and Facebook Page, add Messenger, point the webhook at `https://<your-domain>/api/messenger`, and set `MESSENGER_VERIFY_TOKEN`, `MESSENGER_PAGE_ACCESS_TOKEN`, `MESSENGER_APP_SECRET`.

After changing `src/db/schema.ts`, run `npm run db:generate` to create a new migration.

## Roadmap: making it work for more families

**Next for your own household**
1. Recurring income: payday reminders and auto-entries for fixed salaries (15th/30th).
2. Receipt photos and voice notes through a real AI provider.
3. Push notifications for bills due in 3 days and budget alerts (PWA push).
4. Edit and delete entries; split one expense across categories.
5. Accounts and wallets (cash, GCash, BPI, credit card) with transfers between them, so balances match real accounts.
6. Debt tracker: loans, credit cards, Pag-IBIG/SSS loans, with payoff date and interest.
7. Year-end report: 13th month pay plan, yearly totals, tax-ready income summary.

**To open it to other families**
1. Several families per user (e.g. your household plus your parents' padala plan), with a family switcher.
2. Phone-number login with OTP, password reset, and per-member permissions (who can see income, approve requests, edit budgets).
3. Ready-made templates: OFW family, young couple, single parent, family with a sari-sari store.
4. A language switch (English / Filipino / Cebuano). All text is in English now; screen text lives in the page files and `src/ai/rules.ts`, so the next step is moving it into one translations file.
5. Filipino-specific helpers: paluwagan tracker, 13th month planner, school-year calendar for tuition and supplies, fiesta/Pasko sinking funds.
6. Shared goals between families (siblings chipping in for parents' medicine or a house repair).
7. Viber bot and SMS fallback for members without data.
8. Privacy before launch: consent screens, data export and delete, Data Privacy Act compliance, audit log.
9. Paid plan ideas: free for one family; paid for multiple families, receipt AI, and bank/e-wallet import.

## Turning on reminders

1. **Push notifications:** run `npm run vapid` and put `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address) in your environment. Push needs HTTPS (any Vercel URL works). On Android, open the app in Chrome and tap *Turn on push notifications* in Plan > Reminders. On iPhone (iOS 16.4+), first use Share > Add to Home Screen, open the app from the Home Screen, then turn them on.
2. **Email:** set `SMTP_URL` (e.g. `smtps://user:app-password@smtp.gmail.com:465`, or Brevo, Resend, Mailgun SMTP) and `EMAIL_FROM`.
3. **Daily schedule:** on Vercel, `vercel.json` runs `/api/cron/reminders` every day at 00:00 UTC (8:00 AM Philippine time). Set `CRON_SECRET` and Vercel sends it automatically. On other hosts, schedule `npm run reminders` daily, or call the endpoint with `Authorization: Bearer <CRON_SECRET>`.
4. Set `APP_URL` to your public address so links in emails work.

Use *Send me a test reminder* on the Reminders page to check both channels.

## Statement formats

The importer was built and tested with fictional statements (`tests/fixtures`, regenerate with
`python3 tests/fixtures/make_fixtures.py`), not real bank files. Each bank lays out its statements
differently, so test with a real (redacted) UnionBank savings and credit card statement and add it
as a fixture if anything is misread. Live bank connections (BSP Open Finance, or providers such as
Brankas or Finverse) need a business agreement and are on the roadmap.

## Known limits and next steps

- **Messenger 24-hour rule:** Meta only allows free-form bot messages within 24 hours of the user's last message. Sending the weekly summary on a schedule needs an approved message tag or another channel (Viber, SMS, push notifications).
- **Data Privacy Act:** this stores family financial data. Before a public launch: privacy notice, consent screens, and check whether National Privacy Commission registration applies.
- **The app tracks money; it never holds or moves it.** Keep it that way until licensing is sorted.
- One family per user for now.
- Next: real AI provider (receipt photos, Taglish voice notes), *uwi* (come-home) readiness plan, health emergency buffer, Viber bot, password reset, phone-number login.
