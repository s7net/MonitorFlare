import { plainText } from '@/shared/rich-text';
import type { Incident, Service } from '@/shared/types';

const escapeXml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

// Verdana 11px averages ~6.5px per character; close enough for a flat badge.
const textWidth = (s: string) => Math.round(s.length * 6.5) + 10;

export type BadgeState = 'up' | 'down' | 'maintenance' | 'pending';

const BADGE: Record<BadgeState, { text: string; color: string }> = {
  up: { text: 'up', color: '#2da44e' },
  down: { text: 'down', color: '#cf222e' },
  maintenance: { text: 'maintenance', color: '#0969da' },
  pending: { text: 'pending', color: '#8c959f' },
};

export function badgeState(services: Pick<Service, 'lastStatus'>[]): BadgeState {
  if (services.length === 0 || services.every((s) => !s.lastStatus)) return 'pending';
  if (services.some((s) => s.lastStatus === 'unhealthy')) return 'down';
  if (services.some((s) => s.lastStatus === 'maintenance')) return 'maintenance';
  return 'up';
}

/** Shields-style flat badge: grey label on the left, colored status on the right. */
export function badgeSvg(label: string, state: BadgeState): string {
  const { text, color } = BADGE[state];
  const lw = textWidth(label);
  const rw = textWidth(text);
  const w = lw + rw;
  const l = escapeXml(label);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${l}: ${text}">
<title>${l}: ${text}</title>
<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>
<clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>
<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#555"/><rect x="${lw}" width="${rw}" height="20" fill="${color}"/><rect width="${w}" height="20" fill="url(#s)"/></g>
<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
<text x="${lw / 2}" y="15" fill="#010101" fill-opacity=".3">${l}</text><text x="${lw / 2}" y="14">${l}</text>
<text x="${lw + rw / 2}" y="15" fill="#010101" fill-opacity=".3">${text}</text><text x="${lw + rw / 2}" y="14">${text}</text>
</g></svg>`;
}

export function incidentsRss(brand: string, origin: string, incidents: Incident[]): string {
  const items = incidents
    .slice(0, 50)
    .map((i) => {
      const date = new Date(i.startAt || i.createdAt).toUTCString();
      const status = i.isActive ? 'Ongoing' : 'Resolved';
      return `<item>
<title>${escapeXml(`[${status}] ${i.title}`)}</title>
<description>${escapeXml(plainText(i.message))}</description>
<link>${escapeXml(origin)}/incidents/${escapeXml(i.id)}</link>
<guid isPermaLink="false">${escapeXml(i.id)}</guid>
<pubDate>${date}</pubDate>
</item>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${escapeXml(`${brand} incidents`)}</title>
<link>${escapeXml(origin)}/</link>
<description>${escapeXml(`Incident history for ${brand}`)}</description>
${items}
</channel></rss>`;
}
