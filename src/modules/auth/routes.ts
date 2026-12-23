import { Elysia } from 'elysia';
import { AuthService } from './service';
import { hashPassword, isLegacyHash } from './password';
import { createDatabase } from '@/shared/database';
import { SettingsRepository } from '../settings/repository';
import { TOTP } from '@/shared/totp';
import type { Env } from '@/shared/types';

import { beginLogin, beginRegistration, finishRegistration, listPasskeys, removePasskey, verifySecondStep } from './passkeys';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { ResponseHelper } from '@/shared/response';

export const authRoutes = new Elysia({ prefix: '/api' })
  .derive(async ({ store }) => {
    const env = store as unknown as Env;
    const db = createDatabase(env.DB);
    const authService = new AuthService(env);
    const settingsRepository = new SettingsRepository(db);
    // Load adminUsername and adminPasswordHash from DB (set during installation)
    const settings = await settingsRepository.getAllSettings();
    authService.adminUsername = settings.adminUsername || 'admin';
    if (settings.adminPasswordHash) {
      authService.adminPasswordHash = settings.adminPasswordHash;
    }
    return { authService, settingsRepository, env };
  })

  .post('/auth/login', async ({ request, body, headers, authService, settingsRepository, env }) => {
    const ip = headers['cf-connecting-ip'] || headers['x-forwarded-for'] || '127.0.0.1';

    if (authService.isRateLimited(ip)) {
      return new Response(
        JSON.stringify({ success: false, error: 'Too many failed login attempts. Please wait 15 minutes.' }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const data = (body || {}) as { username?: string; password?: string };
    const username = data.username || '';
    const password = data.password || '';

    const expectedUsername = authService.adminUsername;
    const isUserValid = username === expectedUsername;
    const isPassValid = await authService.verifyPassword(password);

    if (isUserValid && isPassValid) {
      const settings = await settingsRepository.getAllSettings();
      // The password is only known here, so this is where an old hash is replaced. A hash set as a
      // Worker secret stays the owner's; a failed write must not block signing in.
      if (settings.adminPasswordHash && isLegacyHash(settings.adminPasswordHash)) {
        await settingsRepository.updateSettings({ adminPasswordHash: await hashPassword(password) })
          .catch((err) => console.error('[Auth] Could not upgrade the password hash:', err));
      }
      const secondStep = await beginLogin(env.DB, new URL(request.url), username, settings);
      if (secondStep) return secondStep;
      authService.clearFailedAttempts(ip);
      const token = await authService.createToken(username);
      return { success: true, token };
    }

    authService.recordFailedAttempt(ip);
    return new Response(
      JSON.stringify({ success: false, error: 'Invalid username or password' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  })

  .post('/auth/verify-2fa', async ({ request, body, headers, authService, settingsRepository, env }) => {
    const ip = headers['cf-connecting-ip'] || headers['x-forwarded-for'] || '127.0.0.1';
    if (authService.isRateLimited(ip)) return ResponseHelper.error('Too many failed attempts. Try again later.', 429);
    const valid = await verifySecondStep(env.DB, new URL(request.url), authService.adminUsername,
      await settingsRepository.getAllSettings(), (body || {}) as Parameters<typeof verifySecondStep>[4]);
    if (!valid) {
      authService.recordFailedAttempt(ip);
      return ResponseHelper.error('Verification failed or expired. Sign in again.', 401);
    }
    authService.clearFailedAttempts(ip);
    return { success: true, token: await authService.createToken(authService.adminUsername) };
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

  // Admin: change password. Needs the current one; signs out other sessions and returns a new token.
  .post('/admin/password', async ({ env, headers, body, authService, settingsRepository }) => {
    if (!(await authService.verifyCookie(headers.cookie))) {
      return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    }
    const { currentPassword = '', newPassword = '' } = (body || {}) as { currentPassword?: string; newPassword?: string };
    const fail = (error: string, status = 400) =>
      new Response(JSON.stringify({ success: false, error }), { status, headers: { 'Content-Type': 'application/json' } });

    if (!(await authService.verifyPassword(currentPassword))) return fail('Current password is incorrect', 403);
    if (newPassword.length < 8) return fail('The new password must be at least 8 characters');
    if (newPassword === currentPassword) return fail('The new password must be different');

    await settingsRepository.updateSettings({ adminPasswordHash: await hashPassword(newPassword) });
    await env.DB.prepare("DELETE FROM settings WHERE key GLOB 'second-step:*'").run();
    await authService.rotateSessionSecret();
    return { success: true, token: await authService.createToken(authService.adminUsername) };
  })

  .get('/auth/verify', async ({ headers, authService }) => {
    const isValid = await authService.verifyCookie(headers.cookie);
    return { valid: isValid };
  })

  // 2FA Admin Setup API Endpoints
  .get('/admin/2fa/setup', async ({ headers, authService, settingsRepository }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return new Response('Unauthorized', { status: 401 });

    const sysSettings = await settingsRepository.getAllSettings();
    const secret = sysSettings.totpSecret || TOTP.generateSecret(16);
    const otpAuthUrl = TOTP.getOtpAuthUrl(secret, 'admin', sysSettings.brandName || 'MonitorFlare');
    const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(otpAuthUrl)}`;

    return {
      success: true,
      enabled: Boolean(sysSettings.totpEnabled),
      secret,
      qrCodeUrl,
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
    const sysSettings = await settingsRepository.getAllSettings();

    if (sysSettings.totpEnabled && (!sysSettings.totpSecret || !code)) return ResponseHelper.error('Authenticator code required.', 400);
    if (sysSettings.totpSecret && code) {
      const isValid = await TOTP.verifyTOTP(sysSettings.totpSecret, code);
      if (!isValid) {
        return new Response(JSON.stringify({ success: false, error: 'Invalid 6-digit code' }), { status: 400 });
      }
    }

    await settingsRepository.updateSettings({
      totpEnabled: false,
    });

    return { success: true, message: 'Two-Factor Authentication disabled.' };
  });
