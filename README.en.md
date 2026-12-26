[![MonitorFlare intro video, click to watch with sound](.github/intro.webp)](https://cdn.jsdelivr.net/gh/s7net/MonitorFlare@e4e3ad54e8/.github/intro.mp4)

[فارسی](README.md)

# MonitorFlare

A status page and uptime monitor that runs in your own Cloudflare account, on one Worker and one D1 database. It checks your services as often as every minute, alerts you when something breaks, and shows visitors what is up. It is designed to fit Cloudflare's free plan.

The status page and admin panel are in Persian (right to left, Jalali dates) and English.

## Features

**Checks**
- HTTP with expected status, keyword and custom headers
- TCP ports and DNS records (A, AAAA, CNAME, MX, TXT, NS)
- HTTP or ping from chosen regions through [Globalping](https://globalping.io). After a failure, three places are asked, and the service is down only when most of them agree
- Heartbeats for cron jobs and scripts, which call `/api/heartbeat/<token>`
- TLS certificate expiry warnings 14, 7, 3 and 1 days ahead
- An interval of 1, 2, 3, 5 or 10 minutes, and a number of failed checks before an alert

**Status page**
- Uptime for 24 hours, 7 days and 30 days, with a page for each service
- Nested groups, and a logo and country flag for each service
- Announcements with a timeline of updates and the services they affect
- Scheduled maintenance
- Browser notifications for visitors, an RSS feed and SVG badges
- Your own name, logo, color, CSS and JavaScript

**Alerts**
- Telegram, Slack, Discord, a JSON webhook, and browser push
- All integrations, or only the ones you choose for a service
- Editable message templates and repeated "still down" reminders

**Servers**
- Numbers from the server itself, through [monitorflare-node](https://github.com/s7net/monitorflare-node), installed with one command
- CPU and each core, memory, each disk, each network card, TCP connections, temperature and the kernel
- The busiest services, containers and processes, and the open ports
- Charts from 1 hour to 30 days, and alerts when a server goes silent or passes a limit you set
- The server sends its numbers, with no open port, or MonitorFlare asks for them

**Admin panel**
- Hidden behind a path you choose at installation; `/admin` answers 404
- Sign in with a passkey alone, or with the password and an authenticator app code
- More admins, each a viewer, editor or manager, who choose their own password from a one-time link
- JSON backup and restore, scheduled backups to Telegram, and an SLA report in CSV
- Updates installed from the panel, by hand or automatically

## Install

### With the installer

[MonitorFlare-installer](https://github.com/s7net/MonitorFlare-installer) sets everything up from the browser: it creates the database, uploads the Worker and turns on the schedule. You need a Cloudflare API token; the installer lists the permissions.

### From the command line

You need Node.js and a Cloudflare account.

1. Get the code:

   ```bash
   git clone https://github.com/s7net/MonitorFlare.git
   cd MonitorFlare
   npm install
   npx wrangler login
   ```

2. Create the database and note its `database_id`:

   ```bash
   npx wrangler d1 create monitorflare
   ```

3. Create `wrangler.toml` in the project folder. It is not in the repository, because it holds your own IDs.

   ```toml
   name = "monitorflare"
   main = "src/index.ts"
   compatibility_date = "2024-09-23"
   compatibility_flags = ["nodejs_compat_v2"]

   [[d1_databases]]
   binding = "DB"
   database_name = "monitorflare"
   database_id = "your-database-id"

   [triggers]
   crons = ["* * * * *"]
   ```

   Keep the cron at every minute. The check interval is a setting in the panel.

4. Create the tables and deploy:

   ```bash
   npm run db:migrate:remote
   npm run deploy
   ```

5. Set a first password. Wrangler asks for the value:

   ```bash
   npx wrangler secret put ADMIN_PASSWORD
   ```

6. Choose your own panel path. The default, `/manage-x7k9`, is public:

   ```bash
   npx wrangler d1 execute monitorflare --remote --command "INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_panel_path', '/your-path')"
   ```

7. Open `https://<your-worker>/your-path` and sign in as `admin`. Then, in the panel:
   - Change the password under **Profile**. The new one is stored in the database as a salted hash and replaces the secret, which you can then delete.
   - Set the public domain, so links in alerts point to the right place.

## Configuration

Nearly everything is set in the admin panel and kept in D1. These Worker secrets are optional:

| Secret | Purpose |
|---|---|
| `ADMIN_PASSWORD` | First password, used until one is saved in the panel |
| `CF_API_TOKEN` | Lets the Worker update itself. Needs the Workers Scripts edit permission |
| `SESSION_SECRET` | Signs sessions. Without it, a random one is created and kept in D1 |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Fallback bot for alerts when no integration in the panel sends them |
| `TELEGRAM_BACKUP_CHAT_ID` | Fallback chat for backups |

If you set `SESSION_SECRET` yourself, changing the password does not sign out other sessions.

### Badges and feed

| Address | Content |
|---|---|
| `/badge.svg` | State of all services |
| `/badge/<service id>.svg` | State of one service |
| `/incidents.rss` | Announcements |

Add `?label=API` to a badge to change its text.

## Update

- **Panel:** open **Updates**. The Worker downloads the latest build from the installer repository and replaces its own code. Data and settings are kept.
- **Command line:** run `git pull`, `npm install`, `npm run db:migrate:remote` and `npm run deploy`.

Download a backup first. Once you have signed in on a version with salted password hashes (December 2026 or later), older versions cannot read your password.

## Free plan limits

| Cloudflare limit | How MonitorFlare stays under it |
|---|---|
| 50 external requests per run | Checks use at most 40. Extra services are split into rounds, so each one is checked less often. The Services page shows this |
| 100,000 D1 rows written per day | Each minute's results go into one row, which is written to the history every 15 minutes |
| 5 million D1 rows read per day | Uptime totals are saved, and public answers are reused for 30 seconds |
| 100,000 requests per day | An open status page makes about one request a minute, and none while its tab is hidden. A server that reports every 5 minutes makes about 290 a day |

Failed checks are also stored one by one, so long outages write more. History is kept for 30 days. If you have the paid Workers plan, select it on the Services page to raise the limit on checks per run.

## Security

- Passwords are stored with salted PBKDF2. After five failed sign-ins, an address is blocked for up to 15 minutes.
- Cloudflare and Telegram tokens stay on the server; the panel shows only their last four characters.
- **Backup files contain secrets**, including tokens and the password hash. Store them safely.

## Development

The Worker is in `src/` (Elysia, Drizzle, D1). The interface is in `web/` (React, Cloudflare Kumo) and is built into `src/modules/ui/assets.generated.ts`.

```bash
npm install
npm --prefix web install
npm --prefix web run build
npm run db:migrate:local
npm run dev
```

For a local password, put `ADMIN_PASSWORD=...` in `.dev.vars`.

Run the tests against a finished build:

```bash
npx wrangler deploy --dry-run --outdir dist
node tests/release.mjs dist/index.js
node tests/accounts.mjs dist/index.js
node tests/budget.mjs
node tests/outage.mjs
node tests/rich-text.mjs
node tests/telegram.mjs
```

`budget.mjs` and `outage.mjs` need a Node.js version that runs TypeScript files directly, such as 24.

To publish a release, copy `dist/index.js` to `public/worker-bundle.js` in the installer repository. Panels offer it as an update once it is on `main`.

## License

MIT. Made by [s7net](https://github.com/s7net).
