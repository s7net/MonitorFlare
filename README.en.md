[![MonitorFlare intro video, click to watch with sound](.github/intro.webp)](https://cdn.jsdelivr.net/gh/s7net/MonitorFlare@e4e3ad54e8/.github/intro.mp4)

# MonitorFlare

Free uptime monitoring and a status page, in your own Cloudflare account.

[Install](https://monitorflare-installer.pages.dev) | [Website](https://monitorflare-site.pages.dev) | [Guide](docs/guide.en.md) | [فارسی](README.md)

This started as a fork of a friend's abandoned project. I kept going because I couldn't find a complete one that runs entirely on Cloudflare with no extra server. Most of the work went into making it run well on the free plan. We use it every day.

<table>
<tr><td width="50%"><img src=".github/features/02-status-page.png" alt="Status page"></td><td width="50%"><img src=".github/features/04-outages.png" alt="Outage history"></td></tr>
<tr><td width="50%"><img src=".github/features/05-announcements.png" alt="Announcements"></td><td width="50%"><img src=".github/features/07-alerts.png" alt="Alert channels"></td></tr>
</table>

## Features

- Checks for websites, ports, DNS, ping and cron jobs, as often as every minute
- Alerts on Telegram, Discord, Slack, webhooks and in the browser
- Status page in Persian and English
- Announcements and planned maintenance
- Server monitoring with [monitorflare-node](https://github.com/s7net/monitorflare-node)
- SSL expiry reminders
- Several admins with different access, passkey sign-in
- Automatic backups to Telegram
- Updates from the panel

A failed service is checked again before an alert goes out, so a one-second glitch won't wake you up.

## Install

1. Create an API token in Cloudflare.
2. Open the [installer](https://monitorflare-installer.pages.dev) and paste it. The permissions it needs are listed there.
3. Sign in to the panel and add your first service.

The [guide](docs/guide.en.md) covers terminal installs, settings and local development.

## Notes

- The free Cloudflare plan handles about 40 checks a minute. With more services than that, they take turns.
- History is kept for 30 days.
- Backup files include your tokens, so don't share them.

Found a bug or have an idea? Open an [issue](https://github.com/s7net/MonitorFlare/issues).

This fork is maintained by [AmirHossein Soleimani (s7net)](https://s7net.ir).

MIT license
