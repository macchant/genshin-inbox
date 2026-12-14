# Aquilonia player support

[Send a message](https://aquilonia-inbox.aquilonia-inbox.workers.dev/) · [Check your inbox](https://aquilonia-inbox.aquilonia-inbox.workers.dev/#inbox)

Aquilonia lets players send support requests and follow up with a private inbox code. Staff can search the queue, reply, resolve requests and reopen conversations. Each conversation has its own history.

A Cloudflare Worker serves the HTML, CSS and JavaScript and handles the API. Cloudflare D1 stores requests and replies. Telegram alerts are optional. The repository uses a placeholder database ID for local development.

## Try locally

Windows users with Node and npm can open PowerShell in the repository folder and run `./Start-local.ps1`. It installs project dependencies and, for older Node installations, a project-local Node 22.22 under `.wrangler/runtime`. It leaves the system Node installation unchanged. Internet access is needed for the first install.

Alternatively, with Node 22.19+ or current Node 24, run the following from the project directory.

```sh
npm ci
npm run setup
npm test
npm run dev
```

Open the URL printed by Wrangler, usually [http://127.0.0.1:8787](http://127.0.0.1:8787). Use a different port with `npm run dev -- --port 8788` if needed. A static HTML preview alone cannot process messages. Stop the server with Ctrl+C.

- **Write** a message with a test name and a 4–20 digit UID. Copy the private code from the confirmation. It opens exactly that conversation.
- **My inbox** accepts the code on any browser. Up to ten recent codes stay in this tab’s session storage. Clear them with **Clear all**. Treat the code as private. There is no recovery through a public player UID.
- **Staff** opens from Help or [/#admin](http://127.0.0.1:8787/#admin). Local setup generates a random password in the project's hidden `.dev.vars` file. Use the value following `ADMIN_TOKEN=`. This file is local only. Sign out when finished.
- **Queue** supports search, status counts, pagination, multiple replies, resolution and reopening. A player follow-up moves a conversation back to Pending. The daily count uses UTC.
- **Contact** is optional information for staff. Replies appear in the inbox. The app does not automatically send emails or Discord messages.

Local data stays in `.wrangler/state`. The test suite uses a separate temporary database and synthetic messages.

## Publish on Cloudflare

Use Node 22.19+ or Node 24. Install dependencies with `npm ci` in the project directory. An account with permission to create Workers and D1 databases is needed for these steps.

1. Run `npx wrangler login` and then `npx wrangler d1 create aquilonia-inbox`. If offered automatic changes, keep only one binding named `DB`.
2. In `wrangler.jsonc`, replace the all-zero `database_id` with the UUID of your new database. Confirm the binding is named `DB`. Pick a different Worker name if the account already has an unrelated Worker called aquilonia-inbox.
3. Run `npm run db:remote` to apply the schema. If preserving old conversations, follow the import section below before directing players to this site.
4. Run `npx wrangler deploy --dry-run` and `npm run deploy`. Staff access is disabled until the next step.
5. Run `npx wrangler secret put ADMIN_TOKEN` and enter a long, unique staff password at the prompt. Do not commit it. Use your own password manager to keep a copy.
6. Open the new workers.dev URL. Send a test message, copy the code, sign in through Help, reply and check the reply with the code. Confirm the staff list and count of imported messages before switching any public link.

## Telegram notifications

The staff queue shows whether both Telegram settings are present. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open Workers & Pages, select aquilonia-inbox, and open Settings → Variables and Secrets. Add the following two **Secret** values and deploy the change.

- **TELEGRAM_BOT_TOKEN** is the existing bot token from [BotFather](https://t.me/BotFather). Keep it private.
- **TELEGRAM_ADMIN_ID** is the numeric chat ID that receives alerts. Preserve any leading minus sign for a group. For a private chat, start the bot in Telegram first.

Alternatively, in this project after signing in with Wrangler, run each command and enter the matching value when prompted.

```sh
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_ADMIN_ID
```

Refresh the staff queue. **Send Telegram test** sends a single fixed message to the configured destination without creating a support request. A successful test means Telegram accepted the message. Check the intended chat before relying on the integration.

New requests, player follow-ups and staff replies send the name, UID, topic, message and short reference to that chat. Use a private staff destination. Inbox codes and optional contact details are omitted. Delivery is best effort. Existing messages are not resent when settings change. A Telegram failure does not roll back a saved support message.

## Existing deployments

The bundled redirects handle legacy paths on Cloudflare. The Vercel configuration skips automatic deployments from main to keep the previous Vercel site intact. The new JSON API is for the bundled frontend. Update external integrations that use the previous action names.

## Bring over existing messages

First back up the old database. Use a final snapshot once old-site submissions are paused for the cutover. Export the old `messages` table as a UTF-8 JSON array with the original column names and UID strings. You can obtain a single array using this read-only query and saving the array value without the surrounding results table.

```sql
SELECT json_agg(m ORDER BY m.created_at) AS messages FROM messages AS m;
```

For an empty table skip the import. Keep the export outside the public folder in `private/messages.json`. Generate the import **once** and use the same SQL file for both the local rehearsal and remote import.

```sh
node scripts/import.mjs private/messages.json
npx wrangler d1 execute DB --local --file=private/import.sql
npx wrangler d1 execute DB --local --command="SELECT status, count(*) FROM tickets GROUP BY status"
```

Check totals, replies and sample dates in the local staff queue. For the new, empty production database after applying its schema, run the following.

```sh
npx wrangler d1 execute DB --remote --file=private/import.sql
npx wrangler d1 execute DB --remote --command="SELECT status, count(*) FROM tickets GROUP BY status"
```

The converter preserves message IDs, UIDs, names, source, contact, status, dates and existing replies. Older requests are categorized as General question. The same SQL can be retried after interruption. It skips existing IDs and does not synchronize edits made later on the old site.

Older requests never had private inbox codes. The converter creates one per request and writes the mapping in `private/receipts.json`. Protect this file and provide an individual code only to the verified player. Generating a different file will create different codes. The database stores only code hashes. Never publish the private directory, exports, password files or local database. Retain a separate backup until the cutover is verified.

## Maintenance

- The app runs on demand. No idle keepalive is included. Read [D1 pricing and quotas](https://developers.cloudflare.com/d1/platform/pricing/) and [platform limits](https://developers.cloudflare.com/d1/platform/limits/) before relying on the free plan. Keep independent backups.
- Use [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) for schema changes. Add a new migration instead of changing an applied one.
- The public app uses native HTML, CSS and browser JavaScript. The background is an original generated illustration. Lora and Public Sans are served locally with their licenses in `public/`.
- The Worker uses prepared SQL, an eight-hour staff session and request rate limits. The app is designed for a single support team with one shared staff password.
