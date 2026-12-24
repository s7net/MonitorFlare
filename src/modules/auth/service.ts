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

export class AuthService {
  public adminPasswordHash?: string;
  private adminPasswordFallback?: string;
  private sessionSecret?: string;
  private envSessionSecret?: string;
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
    if (this.sessionSecret) return this.sessionSecret;
    if (!this.db) throw new Error('No session secret available');
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const fresh = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    // INSERT OR IGNORE keeps the first secret if two requests race.
    await this.db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('session_secret', ?)").bind(fresh).run();
    const row = await this.db.prepare("SELECT value FROM settings WHERE key = 'session_secret'").first<{ value: string }>();
    if (!row?.value) throw new Error('No session secret available');
    this.sessionSecret = row.value;
    return row.value;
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

  private async signToken(claims: { sub: string } | { acc: string }): Promise<string> {
    const header = { alg: 'HS256', typ: 'JWT' };
    const payload = {
      ...claims,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 86400, // 24 hours
    };

    const encodedHeader = this.base64UrlEncode(JSON.stringify(header));
    const encodedPayload = this.base64UrlEncode(JSON.stringify(payload));
    const dataToSign = `${encodedHeader}.${encodedPayload}`;

    const signature = await this.signHMAC(dataToSign, await this.getSessionSecret());
    return `${dataToSign}.${signature}`;
  }

  /**
   * Verifies JWT token validity and expiration
   */
  private async readToken(token?: string): Promise<{ sub?: string; acc?: string; iat?: number } | null> {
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
    const token = await this.readToken(cookieHeader?.match(/(?:^|;\s*)auth=([^;]+)/)?.[1]);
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
