import crypto from 'node:crypto';
import { isRequestHttps, parseCookies } from './auth.ts';

export const GCAL_STATE_COOKIE_NAME = 'dwp_gcal_state_nonce';
const STATE_TTL_SECONDS = 10 * 60;

const globalCryptoFallback = globalThis as typeof globalThis & {
  __dwpCalendarFallbackKey?: Buffer;
};

function getEncryptionKey(): Buffer {
  const secret =
    process.env.CALENDAR_TOKEN_ENCRYPTION_KEY?.trim() ||
    process.env.GOOGLE_CLIENT_SECRET?.trim() ||
    '';
  if (secret) {
    return crypto
      .createHash('sha256')
      .update(`dwp-google-calendar-token-v1:${secret}`, 'utf8')
      .digest();
  }
  if (!globalCryptoFallback.__dwpCalendarFallbackKey) {
    globalCryptoFallback.__dwpCalendarFallbackKey = crypto.randomBytes(32);
  }
  return globalCryptoFallback.__dwpCalendarFallbackKey;
}

export function encryptCalendarToken(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString(
    'base64url'
  )}`;
}

export function decryptCalendarToken(payload: string | null | undefined): string | null {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function extractGcalStateNonceCookie(req: Request): string | null {
  const cookies = parseCookies(req.headers.get('cookie'));
  return cookies[GCAL_STATE_COOKIE_NAME] || null;
}

export function buildGcalStateNonceSetCookieHeader(nonce: string, req: Request): string {
  const encoded = encodeURIComponent(nonce);
  if (isRequestHttps(req)) {
    // Unpartitioned cookie so the top-level OAuth popup callback can read the nonce set by the opener iframe
    return `${GCAL_STATE_COOKIE_NAME}=${encoded}; Path=/api/calendar/google/callback; Max-Age=${STATE_TTL_SECONDS}; HttpOnly; Secure; SameSite=None`;
  }
  return `${GCAL_STATE_COOKIE_NAME}=${encoded}; Path=/api/calendar/google/callback; Max-Age=${STATE_TTL_SECONDS}; HttpOnly; SameSite=Lax`;
}

export function buildClearGcalStateNonceCookieHeader(req: Request): string {
  if (isRequestHttps(req)) {
    return `${GCAL_STATE_COOKIE_NAME}=; Path=/api/calendar/google/callback; Max-Age=0; HttpOnly; Secure; SameSite=None`;
  }
  return `${GCAL_STATE_COOKIE_NAME}=; Path=/api/calendar/google/callback; Max-Age=0; HttpOnly; SameSite=Lax`;
}

export function resolveGoogleCalendarRedirectUri(req: Request): string {
  const explicit = process.env.GOOGLE_CALENDAR_REDIRECT_URI?.trim();
  if (explicit) return explicit;

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && !appUrl.includes('MY_APP_URL')) {
    return `${appUrl.replace(/\/+$/, '')}/api/calendar/google/callback`;
  }

  const netlifyUrl = process.env.URL?.trim();
  if (netlifyUrl) {
    return `${netlifyUrl.replace(/\/+$/, '')}/api/calendar/google/callback`;
  }

  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || req.headers.get('host')?.split(',')[0]?.trim();
  if (host) {
    const proto = isRequestHttps(req) ? 'https' : 'http';
    return `${proto}://${host}/api/calendar/google/callback`;
  }

  const reqUrl = new URL(req.url);
  return `${reqUrl.origin}/api/calendar/google/callback`;
}
