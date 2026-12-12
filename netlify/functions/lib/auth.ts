import crypto from 'node:crypto';
import firebaseConfig from '../../../firebase-applet-config.json' with { type: 'json' };
import type { AuthProvider, AuthUser } from '../../../src/types/auth.ts';

export const SESSION_COOKIE_NAME = 'dwp_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex || keyHex.length !== 128) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const storedBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getSessionExpiryIso(): string {
  return new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
}

export function parseCookies(cookieHeader: string | null | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function extractAuthCredentials(req: Request): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return { token: bearer, source: 'bearer' };
    }
  }
  const cookies = parseCookies(req.headers.get('cookie'));
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: null, source: null };
}

export function isRequestHttps(req: Request): boolean {
  const forwardedProto = req.headers.get('x-forwarded-proto');
  if (forwardedProto) {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildSessionSetCookieHeader(token: string, req: Request): string {
  const encoded = encodeURIComponent(token);
  if (isRequestHttps(req)) {
    return `${SESSION_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; Secure; SameSite=None; Partitioned`;
  }
  return `${SESSION_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax`;
}

export function buildClearSessionCookieHeader(req: Request): string {
  if (isRequestHttps(req)) {
    return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
  }
  return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}

export function isMutationCsrfSafe(req: Request, credentialSource: 'bearer' | 'cookie' | null): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  if (credentialSource === 'bearer') {
    return true;
  }
  if (req.headers.get('x-requested-with') === 'DailyWorkPlanner') {
    return true;
  }
  const expectedHost = (
    req.headers.get('x-forwarded-host') ||
    req.headers.get('host') ||
    ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();

  const origin = req.headers.get('origin');
  if (origin && expectedHost) {
    try {
      return new URL(origin).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }
  return false;
}

export function mapUserRow(row: Record<string, unknown>): AuthUser {
  const provider: AuthProvider = row.auth_provider === 'google' ? 'google' : 'email';
  return {
    id: String(row.id),
    email: String(row.email ?? ''),
    displayName: String(row.display_name ?? ''),
    authProvider: provider,
  };
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 300;
  const match = cacheControl.match(/max-age=(\d+)/i);
  return match ? Math.max(60, Number(match[1])) : 300;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && cachedCerts.expiresAtMs > now) {
    return cachedCerts.certs;
  }

  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Could not fetch Firebase token verification certificates.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const maxAge = parseMaxAgeSeconds(res.headers.get('cache-control'));
  cachedCerts = {
    certs,
    expiresAtMs: now + maxAge * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

export interface VerifiedFirebaseIdentity {
  sub: string;
  email: string;
  name: string;
  emailVerified: boolean;
  provider: AuthProvider;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseIdentity> {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Missing Firebase sign-in token.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Firebase sign-in token format.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: unknown; kid?: unknown };
  let payload: {
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    email?: unknown;
    email_verified?: unknown;
    name?: unknown;
    firebase?: { sign_in_provider?: unknown };
  };

  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    throw new Error('Invalid Firebase sign-in token payload.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported Firebase sign-in token algorithm.');
  }

  const projectId = firebaseConfig.projectId;
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Sign-in session expired. Please try again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Invalid sign-in token issue time.');
  }
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 300) {
    throw new Error('Invalid sign-in token auth time.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Sign-in token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Sign-in token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new Error('Invalid account identifier.');
  }
  if (typeof payload.email !== 'string' || !payload.email.includes('@')) {
    throw new Error('Account email was not provided.');
  }

  let certs = await fetchGooglePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await fetchGooglePublicCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new Error('Unable to verify sign-in signature.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureValid = verifier.verify(pem, Buffer.from(sigB64, 'base64url'));
  if (!signatureValid) {
    throw new Error('Invalid sign-in token signature.');
  }

  const email = payload.email.trim().toLowerCase();
  const name =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim().slice(0, 80)
      : email.split('@')[0] || 'User';

  const signInProvider = payload.firebase?.sign_in_provider;
  const provider: AuthProvider = signInProvider === 'google.com' ? 'google' : 'email';

  return {
    sub: payload.sub,
    email,
    name,
    emailVerified: payload.email_verified === true,
    provider,
  };
}
