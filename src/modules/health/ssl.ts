import { getJson, setJson } from '@/shared/kv';
import { globalpingHeaders } from './globalping';
import type { Service } from '@/shared/types';
import type { NotificationService } from '../notifications/service';

// Workers cannot read a site's TLS certificate, so expiry comes from a Globalping HTTPS measurement.

export interface SslStatus {
  expiresAt?: string;
  issuer?: string;
  error?: string;
  checkedAt: string;
  /** Smallest warning threshold (days) already alerted for this certificate. */
  alertedAt?: number;
}

const KEY = 'ssl_status';
const THRESHOLDS = [14, 7, 3, 1];
const DAY = 24 * 60 * 60 * 1000;

const SSL_TEMPLATE = `🔒 *SSL CERTIFICATE EXPIRING*

🏷️ *Service:* \`{{service_name}}\`
🌐 *Endpoint:* \`{{service_url}}\`
⏳ *Details:* {{error}}
🕐 *Time:* \`{{time}}\``;

export const listSslStatus = (db: D1Database) => getJson<Record<string, SslStatus>>(db, KEY, {});

export const sslEligible = (s: Service) => Boolean(s.sslCheck) && s.checkType !== 'heartbeat' && /^https:\/\//i.test(s.url);

export async function fetchCertificate(url: string, token?: string): Promise<Omit<SslStatus, 'alertedAt'>> {
  const checkedAt = new Date().toISOString();
  try {
    const host = new URL(url).hostname;
    const create = await fetch('https://api.globalping.io/v1/measurements', {
      method: 'POST',
      headers: globalpingHeaders(token),
      body: JSON.stringify({
        type: 'http',
        target: host,
        limit: 1,
        measurementOptions: { protocol: 'HTTPS', request: { method: 'HEAD', path: '/' } },
      }),
    });
    const created = (await create.json().catch(() => null)) as any;
    if (!create.ok || !created?.id) return { checkedAt, error: created?.error?.message || `Globalping error (HTTP ${create.status})` };

    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const poll = (await (await fetch(`https://api.globalping.io/v1/measurements/${created.id}`, { headers: globalpingHeaders(token) })).json()) as any;
      if (poll?.status !== 'in-progress') {
        const result = poll?.results?.[0]?.result;
        const tls = result?.tls;
        if (!tls?.expiresAt) return { checkedAt, error: result?.rawOutput?.slice(0, 200) || 'No certificate in the response' };
        return { checkedAt, expiresAt: tls.expiresAt, issuer: tls.issuer?.O || tls.issuer?.CN };
      }
    }
    return { checkedAt, error: 'Globalping measurement timed out' };
  } catch (err: any) {
    return { checkedAt, error: err?.message || 'Certificate check failed' };
  }
}

export const daysLeft = (expiresAt: string) => Math.floor((Date.parse(expiresAt) - Date.now()) / DAY);

/** Checks certificates (all eligible services, or just onlyId), stores the results and alerts at 14/7/3/1 days. */
const SSL_EVERY = 12 * 60 * 60 * 1000;

export async function checkCertificates(
  db: D1Database,
  services: Service[],
  notifications: NotificationService,
  baseUrl: string,
  onlyId?: string,
  // The cron passes how many certificates fit in this run's requests; the oldest go first.
  limit = Infinity,
  token?: string,
): Promise<Record<string, SslStatus>> {
  const all = await listSslStatus(db);
  const age = (s: Service) => Date.now() - Date.parse(all[s.id]?.checkedAt ?? '1970-01-01');
  const stale = services.filter((s) => sslEligible(s) && (onlyId ? s.id === onlyId : limit === Infinity || age(s) >= SSL_EVERY));
  for (const service of stale.sort((a, b) => age(b) - age(a)).slice(0, limit)) {
    const prev = all[service.id];
    const next: SslStatus = { ...(await fetchCertificate(service.url, token)) };
    if (!next.expiresAt) {
      all[service.id] = { ...next, alertedAt: prev?.alertedAt };
      continue;
    }
    const days = daysLeft(next.expiresAt);
    // A renewed certificate (new expiry date) starts over.
    let alertedAt = prev?.expiresAt === next.expiresAt ? prev.alertedAt : undefined;
    const due = THRESHOLDS.filter((t) => days <= t).pop();
    if (due !== undefined && (alertedAt === undefined || due < alertedAt)) {
      const when = new Date(next.expiresAt).toISOString().slice(0, 10);
      const detail = days < 0 ? `Certificate expired on ${when}` : `Certificate expires in ${days} day(s), on ${when}`;
      await notifications.sendAlert('down', service, { responseTime: 0, error: detail, region: 'SSL' }, SSL_TEMPLATE, baseUrl);
      alertedAt = due;
    }
    all[service.id] = { ...next, alertedAt };
  }
  // Forget services that were deleted or had the check turned off.
  const keep = new Set(services.filter(sslEligible).map((s) => s.id));
  for (const id of Object.keys(all)) if (!keep.has(id)) delete all[id];
  await setJson(db, KEY, all);
  return all;
}
