export const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'] as const;

const TYPE_CODES: Record<string, number> = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28 };
const RCODES: Record<number, string> = { 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN (domain does not exist)', 5: 'REFUSED' };

export interface DnsResult {
  isHealthy: boolean;
  responseTime: number;
  error?: string;
  answers: string[];
}

/** "https://example.com/path" or "example.com" → "example.com" */
export function dnsHost(target: string): string {
  const t = target.trim();
  try {
    return new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`).hostname;
  } catch {
    return t;
  }
}

/**
 * Resolves through Cloudflare's DNS-over-HTTPS. Healthy when the name resolves to at least one
 * record of the type and, if expected is set, one of the answers contains it.
 */
export async function checkDns(target: string, type = 'A', expected?: string | null, timeout = 10000): Promise<DnsResult> {
  const host = dnsHost(target);
  const recordType = (DNS_TYPES as readonly string[]).includes(type.toUpperCase()) ? type.toUpperCase() : 'A';
  const start = Date.now();
  try {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${recordType}`, {
      headers: { Accept: 'application/dns-json' },
      signal: AbortSignal.timeout(timeout),
    });
    const responseTime = Date.now() - start;
    if (!res.ok) return { isHealthy: false, responseTime, answers: [], error: `DNS resolver returned HTTP ${res.status}` };
    const data = (await res.json()) as { Status: number; Answer?: Array<{ type: number; data: string }> };
    if (data.Status !== 0) {
      return { isHealthy: false, responseTime, answers: [], error: `DNS lookup failed: ${RCODES[data.Status] ?? `code ${data.Status}`}` };
    }
    const answers = (data.Answer ?? []).filter((a) => a.type === TYPE_CODES[recordType]).map((a) => a.data.replace(/^"|"$/g, ''));
    if (!answers.length) return { isHealthy: false, responseTime, answers, error: `No ${recordType} record found` };
    const want = expected?.trim().toLowerCase();
    if (want && !answers.some((a) => a.toLowerCase().includes(want))) {
      return { isHealthy: false, responseTime, answers, error: `${recordType} record does not match "${expected!.trim()}" (got ${answers.join(', ')})` };
    }
    return { isHealthy: true, responseTime, answers };
  } catch (err) {
    return { isHealthy: false, responseTime: Date.now() - start, answers: [], error: err instanceof Error ? err.message : 'DNS lookup failed' };
  }
}
