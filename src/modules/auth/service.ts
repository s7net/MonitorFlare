import { cleanSessionHours } from '@/shared/session';
import type { Env } from '@/shared/types';
import { matchesHash } from './password';
import { getAccount } from './accounts';
import type { Access, Role } from '@/shared/access';

export interface Session {
  role: Role;
  /** Only for 'custom'. */
  access?: Access;
  name: string;
  since?: string;
  avatar?: string;
}

const authCookie = (header?: string) => header?.match(/(?:^|;\s*)auth=([^;]+)/)?.[1];

export class AuthService {
  public adminPasswordHash?: string;
  private adminPasswordFallback?: string;
  private sessionSecret?: string;
  private envSessionSecret?: string;
  /** How long an unused session lasts; read with the secret. */
  private idleSeconds?: number;
  private db?: D1Database;
  // Set after loading from DB; defaults to 'admin' for backward compatibility
  public adminUsername: string = 'admin';

  constructor(env: Env) {
    this.adminPasswordHash = env.ADMIN_PASSWORD_HASH;
    this.adminPasswordFallback = env.ADMIN_PASSWORD || undefined;
    this.sessionSecret = env.SESSION_SECRET || undefined;
    this.envSessionSecret = env.SESSION_SECRET || undefined;
    this.db = env.DB;
  }

  /**
   * HMAC key for session tokens: SESSION_SECRET if set, otherwise a random per-install
   * secret kept in the settings table (created on first use). Never a shared constant.
   */
  private async getSessionSecret(): Promise<string> {
    if (this.sessionSecret && this.idleSeconds) return this.sessionSecret;
    if (!this.db) throw new Error('No session secret available');
    if (!this.sessionSecret) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const fresh = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      // INSERT OR IGNORE keeps the first secret if two requests race.
      await this.db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('session_secret', ?)").bind(fresh).run();
    }
    // Read together, so knowing how long a session lasts costs no extra request to D1.
    const { results } = await this.db.prepare("SELECT key, value FROM settings WHERE key IN ('session_secret', 'session_hours')").all<{ key: string; value: string }>();
    const stored = Object.fromEntries(results.map((r) => [r.key, r.value]));
    this.idleSeconds = cleanSessionHours(stored.session_hours) * 3600;
    this.sessionSecret ??= stored.session_secret;
    if (!this.sessionSecret) throw new Error('No session secret available');
    return this.sessionSecret;
  }

  /**
   * Signs out every session by replacing the stored per-install secret. A SESSION_SECRET
   * set as a Worker secret cannot be changed from here, so existing sessions stay valid then.
   */
  async rotateSessionSecret(): Promise<void> {
    if (this.envSessionSecret || !this.db) return;
    await this.db.prepare("DELETE FROM settings WHERE key = 'session_secret'").run();
    this.sessionSecret = undefined;
  }

  async verifyPassword(password: string): Promise<boolean> {
    if (this.adminPasswordHash) return matchesHash(password, this.adminPasswordHash);
    // Plain ADMIN_PASSWORD only if explicitly configured; there is no default password.
    return Boolean(this.adminPasswordFallback) && password === this.adminPasswordFallback;
  }

  /**
   * Signs a JWT token with HMAC-SHA256
   */
  createToken(username: string): Promise<string> {
    return this.signToken({ sub: username });
  }

  /** Has no `sub`, so a release from before accounts existed refuses it instead of reading it as the owner. */
  createAccountToken(accountId: string): Promise<string> {
    return this.signToken({ acc: accountId });
  }

  /**
   * The same session with its time starting again, or null when it is over. `iat` stays the moment of signing in,
   * so a new password still ends it.
   */
  async renew(cookieHeader?: string): Promise<string | null> {
    if (!(await this.session(cookieHeader))) return null;
    const { sub, acc, iat } = (await this.readToken(authCookie(cookieHeader)))!;
    return this.signToken(acc ? { acc } : { sub: sub! }, iat);
  }

  private async signToken(claims: { sub: string } | { acc: string }, iat?: number): Promise<string> {
    const secret = await this.getSessionSecret();
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'HS256', typ: 'JWT' };
    const payload = {
      ...claims,
      iat: iat ?? now,
      use: now,
      exp: now + this.idleSeconds!,
    };

    const encodedHeader = this.base64UrlEncode(JSON.stringify(header));
    const encodedPayload = this.base64UrlEncode(JSON.stringify(payload));
    const dataToSign = `${encodedHeader}.${encodedPayload}`;

    const signature = await this.signHMAC(dataToSign, secret);
    return `${dataToSign}.${signature}`;
  }

  /**
   * Verifies JWT token validity and expiration
   */
  private async readToken(token?: string): Promise<{ sub?: string; acc?: string; iat?: number; use?: number } | null> {
    if (!token) return null;

    try {
      const parts = token.split('.');
      // Only signed JWTs; the old btoa(user:pass) token format is no longer accepted.
      if (parts.length !== 3) return null;

      const [header, payload, signature] = parts;
      const expectedSignature = await this.signHMAC(`${header}.${payload}`, await this.getSessionSecret());

      if (signature !== expectedSignature) return null;

      const payloadObj = JSON.parse(this.base64UrlDecode(payload));
      if (payloadObj.exp && Math.floor(Date.now() / 1000) > payloadObj.exp) {
        return null;
      }
      // `exp` is from when the token was signed; a shorter time chosen since then counts at once.
      if ((payloadObj.use ?? payloadObj.iat) + this.idleSeconds! < Math.floor(Date.now() / 1000)) return null;

      return payloadObj;
    } catch {
      return null;
    }
  }

  /**
   * Who is signed in. An account is read on every request, so removing it or changing its role works at once.
   * Throws when the account cannot be read, so a database error is never taken for a visitor.
   */
  async session(cookieHeader?: string): Promise<Session | null> {
    const token = await this.readToken(authCookie(cookieHeader));
    if (token?.acc) {
      const account = this.db && await getAccount(this.db, token.acc);
      return account && (token.iat ?? 0) >= (account.passwordSetAt ?? Infinity)
        ? { role: account.role, name: account.username, since: account.createdAt, access: account.role === 'custom' ? account.access : undefined } : null;
    }
    return token?.sub ? { role: 'owner', name: token.sub } : null;
  }

  async verifyCookie(cookieHeader?: string): Promise<boolean> {
    return Boolean(await this.session(cookieHeader).catch(() => null));
  }

  private async signHMAC(data: string, secret: string): Promise<string> {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const signatureBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
    return this.base64UrlEncodeBuffer(signatureBuffer);
  }

  private base64UrlEncode(str: string): string {
    const bytes = new TextEncoder().encode(str);
    return this.base64UrlEncodeBuffer(bytes.buffer);
  }

  private base64UrlEncodeBuffer(buffer: ArrayBufferLike): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }

  private base64UrlDecode(str: string): string {
    let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) base64 += '=';
    return atob(base64);
  }
}
