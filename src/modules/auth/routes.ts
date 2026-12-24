import { Elysia } from 'elysia';
import { AuthService } from './service';
import { hashPassword, isLegacyHash, matchesHash } from './password';
import { clearAttempts, returnAttempt, takeAttempt } from './attempts';
import { createDatabase } from '@/shared/database';
import { SettingsRepository } from '../settings/repository';
import { TOTP } from '@/shared/totp';
import type { Env } from '@/shared/types';

import { beginPasskeyLogin, beginRegistration, beginSecondStep, finishRegistration, hasPasskey, listPasskeys, removePasskey, verifyPasskeyLogin, verifySecondStep } from './passkeys';
import { OWNER, USERNAME_HELP, addAccount, changePassword, cleanLevel, cleanUsername, createLink, findAccount, isAvatar, listAccounts, listAvatars, openLink, recordLogin, removeAccount, removeOAuthLeftovers, saveAvatar, setAccountRole, setPassword } from './accounts';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { ResponseHelper } from '@/shared/response';
import { isStrongPassword } from '@/shared/password-rules';

const passkeyIp = (headers: Record<string, string | undefined>) => 'passkey ' + (headers['cf-connecting-ip'] || headers['x-forwarded-for'] || '127.0.0.1');

export const authRoutes = new Elysia({ prefix: '/api' })
  .derive(async ({ store }) => {
    const env = store as unknown as Env;
    const db = createDatabase(env.DB);
    const authService = new AuthService(env);
    const settingsRepository = new SettingsRepository(db);
    // Load adminUsername and adminPasswordHash from DB (set during installation)
    const settings = await settingsRepository.readSettings();
    authService.adminUsername = settings.adminUsername || 'admin';
    if (settings.adminPasswordHash) {
      authService.adminPasswordHash = settings.adminPasswordHash;
    }
    return { authService, settingsRepository, env };
  })

  .post('/auth/login', async ({ request, body, headers, authService, settingsRepository, env }) => {
    const ip = headers['cf-connecting-ip'] || headers['x-forwarded-for'] || '127.0.0.1';

    if (!(await takeAttempt(env.DB, ip))) {
      return new Response(
        JSON.stringify({ success: false, error: 'Too many failed login attempts. Please wait 15 minutes.' }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const data = (body || {}) as { username?: string; password?: string };
    const username = String(data.username || '').trim();
    const password = data.password || '';

    const expectedUsername = authService.adminUsername;
    // The owner's name always means the owner. Anything else is an account, or nobody.
    const isOwner = username.toLowerCase() === expectedUsername.toLowerCase();
    const account = username && !isOwner ? await findAccount(env.DB, username) : undefined;
    // One password check whatever the name is, so the answer's timing does not tell which usernames exist.
    const passwordOk = account?.passwordHash ? await matchesHash(password, account.passwordHash) : await authService.verifyPassword(password);
    if (account?.passwordHash && passwordOk) {
      // Only this attempt is given back: a full reset would let an account holder guess the owner's password without a limit.
      await returnAttempt(env.DB, ip);
      await recordLogin(env.DB, account.id);
      return { success: true, token: await authService.createAccountToken(account.id) };
    }

    if (isOwner && passwordOk) {
      const settings = await settingsRepository.readSettings();
      // The password is only known here, so this is where an old hash is replaced. A hash set as a
      // Worker secret stays the owner's; a failed write must not block signing in.
      if (settings.adminPasswordHash && isLegacyHash(settings.adminPasswordHash)) {
        await settingsRepository.updateSettings({ adminPasswordHash: await hashPassword(password) })
          .catch((err) => console.error('[Auth] Could not upgrade the password hash:', err));
      }
      const secondStep = await beginSecondStep(env.DB, new URL(request.url), expectedUsername, settings);
      if (secondStep) {
        await returnAttempt(env.DB, ip);
        return secondStep;
      }
      await clearAttempts(env.DB, ip);
      const token = await authService.createToken(expectedUsername);
      return { success: true, token };
    }

    return new Response(
      JSON.stringify({ success: false, error: 'Invalid username or password' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  })

  .post('/auth/verify-2fa', async ({ request, body, headers, authService, settingsRepository, env }) => {
    const ip = headers['cf-connecting-ip'] || headers['x-forwarded-for'] || '127.0.0.1';
    if (!(await takeAttempt(env.DB, ip))) return ResponseHelper.error('Too many failed attempts. Try again later.', 429);
    const valid = await verifySecondStep(env.DB, new URL(request.url), authService.adminUsername,
      await settingsRepository.readSettings(), (body || {}) as Parameters<typeof verifySecondStep>[4]);
    if (!valid) return ResponseHelper.error('Verification failed or expired. Sign in again.', 401);
    await clearAttempts(env.DB, ip);
    return { success: true, token: await authService.createToken(authService.adminUsername) };
  })

  // The owner's passkey, instead of the password and the code. Asking is counted on its own, so it never uses up password attempts.
  .post('/auth/passkey/options', async ({ request, headers, authService, env }) => {
    const url = new URL(request.url);
    if (!(await hasPasskey(env.DB, url))) return ResponseHelper.error('No passkey works on this address. Sign in with your password.', 404);
    if (!(await takeAttempt(env.DB, passkeyIp(headers)))) return ResponseHelper.error('Too many failed attempts. Try again later.', 429);
    return beginPasskeyLogin(env.DB, url, authService.adminUsername);
  })

  .post('/auth/passkey', async ({ request, body, headers, authService, env }) => {
    const valid = await verifyPasskeyLogin(env.DB, new URL(request.url), authService.adminUsername, (body || {}) as Parameters<typeof verifyPasskeyLogin>[3]);
    if (!valid) return ResponseHelper.error('Verification failed or expired. Sign in again.', 401);
    await clearAttempts(env.DB, passkeyIp(headers));
    return { success: true, token: await authService.createToken(authService.adminUsername) };
  })

  // The one-time link for choosing a password. Without a password it only says whose link it is.
  .post('/auth/set-password', async ({ body, authService, settingsRepository, env }) => {
    const { code, password } = (body || {}) as { code?: string; password?: string };
    const account = await openLink(env.DB, code);
    const expired = () => ResponseHelper.error('This link has expired or was already used. Ask the owner for a new one.', 410);
    if (!account) return expired();
    if (password === undefined) return { username: account.username };
    if (typeof password !== 'string' || password.length > 200 || !isStrongPassword(password, account.username)) return ResponseHelper.error('This password is too weak.', 400);
    if (!(await setPassword(env.DB, account, password))) return expired();
    return {
      success: true, token: await authService.createAccountToken(account.id),
      adminPath: (await settingsRepository.readSettings()).adminPanelPath || '/manage-x7k9',
    };
  })

  // Admin accounts. Only the owner gets here, see access.ts.
  .get('/admin/accounts', async ({ headers, authService, env, set }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    set.headers['Cache-Control'] = 'no-store';
    await removeOAuthLeftovers(env.DB);
    const avatars = await listAvatars(env.DB);
    return {
      owner: authService.adminUsername,
      ownerAvatar: avatars.get(OWNER),
      accounts: (await listAccounts(env.DB)).map((a) => ({
        avatar: avatars.get(a.id),
        id: a.id, username: a.username, role: a.role, access: a.role === 'custom' ? a.access : undefined, lastLoginAt: a.lastLoginAt, hasPassword: Boolean(a.passwordHash),
        linkExpiresAt: a.link && a.link.expiresAt > Date.now() ? a.link.expiresAt : undefined,
      })),
    };
  })

  .post('/admin/accounts', async ({ headers, body, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const input = (body || {}) as { password?: string; username?: string; role?: string; access?: unknown };
    if (!input.password || !(await authService.verifyPassword(input.password))) return ResponseHelper.error('Current password is incorrect.', 403);
    const added = await addAccount(env.DB, authService.adminUsername, input);
    if ('error' in added) return ResponseHelper.error(added.error, 400);
    return { success: true, code: await createLink(env.DB, added.id) };
  })

  // A new link, for someone who missed the first one or forgot their password.
  .post('/admin/accounts/:id/link', async ({ headers, params, body, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { password } = (body || {}) as { password?: string };
    if (!password || !(await authService.verifyPassword(password))) return ResponseHelper.error('Current password is incorrect.', 403);
    const code = await createLink(env.DB, params.id);
    return code ? { success: true, code } : ResponseHelper.error('This account no longer exists.', 404);
  })

  .put('/admin/accounts/:id', async ({ headers, params, body, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { password, ...input } = (body || {}) as { password?: string; role?: string; access?: unknown };
    if (!password || !(await authService.verifyPassword(password))) return ResponseHelper.error('Current password is incorrect.', 403);
    const level = cleanLevel(input);
    if ('error' in level) return ResponseHelper.error(level.error, 400);
    return await setAccountRole(env.DB, params.id, level) ? { success: true } : ResponseHelper.error('This account no longer exists.', 404);
  })

  .delete('/admin/accounts/:id', async ({ headers, params, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    await removeAccount(env.DB, params.id);
    return { success: true };
  })

  .get('/admin/passkeys', async ({ headers, authService, env, set }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    set.headers['Cache-Control'] = 'no-store';
    return listPasskeys(env.DB);
  })

  .post('/admin/passkeys/options', async ({ headers, request, body, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { password, name } = (body || {}) as { password: string; name: string };
    if (!password || !(await authService.verifyPassword(password))) return ResponseHelper.error('Current password is incorrect.', 403);
    return beginRegistration(env.DB, new URL(request.url), authService.adminUsername, name);
  })

  .post('/admin/passkeys/register', async ({ headers, request, body, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { token, response } = (body || {}) as { token: string; response: RegistrationResponseJSON };
    return finishRegistration(env.DB, new URL(request.url), authService.adminUsername, token, response);
  })

  .post('/admin/passkeys/remove', async ({ headers, body, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { password, id } = (body || {}) as { password: string; id: string };
    if (!password || !(await authService.verifyPassword(password))) return ResponseHelper.error('Current password is incorrect.', 403);
    return removePasskey(env.DB, id);
  })

  // The owner's username. Needs the password; sessions stay signed in, because they do not depend on the name.
  .post('/admin/username', async ({ env, headers, body, authService, settingsRepository }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { password, username: wanted } = (body || {}) as { password?: string; username?: string };
    if (!password || !(await authService.verifyPassword(password))) return ResponseHelper.error('Current password is incorrect.', 403);
    const username = cleanUsername(wanted);
    if (!username) return ResponseHelper.error(USERNAME_HELP, 400);
    if (await findAccount(env.DB, username)) return ResponseHelper.error('This username is already taken.', 400);
    await settingsRepository.updateSettings({ adminUsername: username });
    return { success: true, username };
  })

  // The address of the panel. Needs the password: a stolen session must not lock the owner out.
  .post('/admin/panel-path', async ({ headers, body, authService, settingsRepository }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { password, path } = (body || {}) as { password?: string; path?: unknown };
    if (!password || !(await authService.verifyPassword(password))) return ResponseHelper.error('Current password is incorrect.', 403);
    const name = String(path ?? '').trim().replace(/^\/+/, '').toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{3,39}$/.test(name)) return ResponseHelper.error('Use 4 to 40 English letters, digits, - or _.', 400);
    // Addresses the site already answers, and the first one anybody would guess.
    if (['admin', 'badge', 'login', 'uptime', 'incidents', 'monitoring', 'maintenance', 'set-password'].includes(name)) return ResponseHelper.error('This address is reserved. Choose another one.', 400);
    await settingsRepository.updateSettings({ adminPanelPath: `/${name}` });
    return { success: true, path: `/${name}` };
  })

  // One's own picture; without an image it is removed.
  .post('/admin/avatar', async ({ env, headers, body, authService }) => {
    const session = await authService.session(headers.cookie).catch(() => null);
    if (!session) return ResponseHelper.error('Unauthorized', 401);
    const { image } = (body || {}) as { image?: unknown };
    if (image && !isAvatar(image)) return ResponseHelper.error('This picture cannot be used. Choose another one.', 400);
    const id = session.role === 'owner' ? OWNER : (await findAccount(env.DB, session.name))?.id;
    if (!id) return ResponseHelper.error('This account no longer exists.', 404);
    await saveAvatar(env.DB, id, image as string | undefined);
    return { success: true };
  })

  // One's own password, for the owner and for accounts. Needs the current one; signs out other sessions and returns a new token.
  .post('/admin/password', async ({ env, headers, body, authService, settingsRepository }) => {
    const session = await authService.session(headers.cookie).catch(() => null);
    if (!session) return ResponseHelper.error('Unauthorized', 401);
    const { currentPassword, newPassword } = (body || {}) as { currentPassword?: unknown; newPassword?: unknown };
    const account = session.role === 'owner' ? undefined : await findAccount(env.DB, session.name);
    if (session.role !== 'owner' && !account?.passwordHash) return ResponseHelper.error('This account no longer exists.', 404);
    const known = typeof currentPassword === 'string' && (account ? await matchesHash(currentPassword, account.passwordHash!) : await authService.verifyPassword(currentPassword));
    if (!known) return ResponseHelper.error('Current password is incorrect.', 403);
    if (typeof newPassword !== 'string' || newPassword.length > 200 || !isStrongPassword(newPassword, account?.username ?? authService.adminUsername)) return ResponseHelper.error('This password is too weak.', 400);
    if (newPassword === currentPassword) return ResponseHelper.error('The new password must be different.', 400);

    if (account) {
      if (!(await changePassword(env.DB, account.id, newPassword))) return ResponseHelper.error('This account no longer exists.', 404);
      return { success: true, token: await authService.createAccountToken(account.id) };
    }
    await settingsRepository.updateSettings({ adminPasswordHash: await hashPassword(newPassword) });
    await env.DB.prepare("DELETE FROM settings WHERE key GLOB 'second-step:*'").run();
    await authService.rotateSessionSecret();
    return { success: true, token: await authService.createToken(authService.adminUsername) };
  })

  // The panel calls this while someone uses it, so a session ends only after it was unused for the chosen time.
  .post('/auth/renew', async ({ request, headers, authService }) => {
    // The answer holds a session, and CORS lets every site read answers.
    if (headers.origin && URL.parse(headers.origin)?.host !== new URL(request.url).host) return ResponseHelper.error('Forbidden', 403);
    const token = await authService.renew(headers.cookie);
    return token ? { success: true, token } : ResponseHelper.error('Unauthorized', 401);
  })

  .get('/auth/verify', async ({ headers, authService }) => {
    const isValid = await authService.verifyCookie(headers.cookie);
    return { valid: isValid };
  })

  // 2FA Admin Setup API Endpoints
  .get('/admin/2fa/setup', async ({ headers, authService, settingsRepository, set }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return new Response('Unauthorized', { status: 401 });

    set.headers['Cache-Control'] = 'no-store';
    const sysSettings = await settingsRepository.readSettings();
    if (sysSettings.totpEnabled) return ResponseHelper.error('Turn off the authenticator first.', 409);
    // Always a new secret: one that was used before may be known elsewhere.
    const secret = TOTP.generateSecret(32);
    const otpAuthUrl = TOTP.getOtpAuthUrl(secret, 'admin', sysSettings.brandName || 'MonitorFlare');

    return {
      success: true,
      secret,
      otpAuthUrl,
    };
  })

  .post('/admin/2fa/enable', async ({ headers, body, authService, settingsRepository }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return new Response('Unauthorized', { status: 401 });

    const { secret, code } = (body || {}) as { secret?: string; code?: string };
    if (!secret || !code) {
      return new Response(JSON.stringify({ success: false, error: 'Secret and verification code required' }), { status: 400 });
    }

    if ((await settingsRepository.readSettings()).totpEnabled) return ResponseHelper.error('Turn off the authenticator first.', 409);

    const isValid = await TOTP.verifyTOTP(secret, code);
    if (!isValid) {
      return new Response(JSON.stringify({ success: false, error: 'Invalid 6-digit code. Please check your Authenticator app.' }), { status: 400 });
    }

    await settingsRepository.updateSettings({
      totpEnabled: true,
      totpSecret: secret,
    });

    return { success: true, message: 'Two-Factor Authentication successfully enabled!' };
  })

  .post('/admin/2fa/disable', async ({ headers, body, authService, settingsRepository }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return new Response('Unauthorized', { status: 401 });

    const { code } = (body || {}) as { code?: string };
    const sysSettings = await settingsRepository.readSettings();

    if (sysSettings.totpEnabled && (!sysSettings.totpSecret || !code)) return ResponseHelper.error('Authenticator code required.', 400);
    if (sysSettings.totpSecret && code) {
      const isValid = await TOTP.verifyTOTP(sysSettings.totpSecret, code);
      if (!isValid) {
        return new Response(JSON.stringify({ success: false, error: 'Invalid 6-digit code' }), { status: 400 });
      }
    }

    await settingsRepository.updateSettings({
      totpEnabled: false,
      totpSecret: '',
    });

    return { success: true, message: 'Two-Factor Authentication disabled.' };
  });
