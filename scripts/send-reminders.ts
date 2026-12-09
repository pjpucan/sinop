// Sends today's bill reminders. For hosts without Vercel Cron, schedule this daily at 8 AM Manila time:
//   0 0 * * *  cd /path/to/app && npm run reminders
import { getDb } from "../src/db";
import { runReminders } from "../src/lib/reminders";
import { liveSenders } from "../src/lib/notify";

async function main() {
  const db = await getDb();
  const result = await runReminders(db, liveSenders, { appUrl: process.env.APP_URL || "http://localhost:3000" });
  console.log(JSON.stringify(result));
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
