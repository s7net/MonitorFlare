[![MonitorFlare intro video, click to watch with sound](.github/intro.webp)](https://cdn.jsdelivr.net/gh/s7net/MonitorFlare@e4e3ad54e8/.github/intro.mp4)

# MonitorFlare

Checks your sites and servers, tells you when something is down, and gives your users a status page. It needs no server: it runs in your own Cloudflare account, and the free plan is usually enough.

[Install](https://installer.monitorflare.ir) · [Guide](docs/guide.en.md) · [فارسی](README.md)

## What it does

It checks websites, ports, DNS and ping as often as every minute. Cron jobs get a link to call, and you hear about it when they miss their time. It also watches SSL expiry dates.

One failed check is not an outage. It checks again first, and if the service really is down it messages you on Telegram, Discord, Slack, a webhook or in the browser. You can rewrite the messages.

The status page is in Persian and English. You can post announcements, plan maintenance, and use your own logo, colors and domain.

Install the [node](https://github.com/s7net/monitorflare-node) on a server and its CPU, memory, disks, network and containers show up in the panel too. That server can also check your other sites, which saves Cloudflare requests.

The panel also has separate access for each admin, passkeys and two-step sign-in, automatic backups to Telegram, and one-click updates.

## Install

Go to [installer.monitorflare.ir](https://installer.monitorflare.ir), paste a Cloudflare token and wait. It tells you which permissions the token needs.

To install from a terminal, follow the [guide](docs/guide.en.md). It also covers the extra settings, the free plan's limits and running the project locally.

## Good to know

- Backup files contain your tokens. Keep them private.
- The free plan checks about 40 services a minute. With more than that, they take turns.
- History is kept for 30 days.

Found a bug? [Open an issue](https://github.com/s7net/MonitorFlare/issues).

License: MIT

This fork is maintained by [AmirHossein Soleimani (s7net)](https://s7net.ir).
