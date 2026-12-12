import type { Config } from '@netlify/functions';
import crypto from 'node:crypto';
import {
  buildClearSessionCookieHeader,
  buildSessionSetCookieHeader,
  extractAuthCredentials,
  generateSessionToken,
  getSessionExpiryIso,
  hashSessionToken,
  isMutationCsrfSafe,
  mapUserRow,
  verifyFirebaseIdToken,
} from './lib/auth.ts';
import { ensureDatabaseReady, getDb, resolvePgSessionUser } from './lib/db.ts';

function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...(extraHeaders || {}),
    },
  });
}

function extractAuthAction(reqUrl: string): string {
  const url = new URL(reqUrl);
  const match = url.pathname.match(/^\/api\/auth\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : '';
}

async function createSessionForUser(userId: string): Promise<string> {
  const { sql } = getDb();
  const sessionToken = generateSessionToken();
  const tokenHash = hashSessionToken(sessionToken);
  const expiresAt = getSessionExpiryIso();
  const sessionId = crypto.randomUUID();

  await sql`
    INSERT INTO sessions (id, user_id, token_hash, expires_at)
    VALUES (${sessionId}, ${userId}, ${tokenHash}, ${expiresAt})
  `;
  return sessionToken;
}

export default async function handler(req: Request): Promise<Response> {
  try {
    await ensureDatabaseReady();
    const { sql } = getDb();
    const action = extractAuthAction(req.url);

    if (req.method === 'GET' && action === 'me') {
      const { user } = await resolvePgSessionUser(req);
      if (!user) {
        return jsonResponse({ user: null });
      }
      const { token } = extractAuthCredentials(req);
      return jsonResponse({ user, sessionToken: token || undefined });
    }

    // Unified Firebase Auth session exchange (Google + Email/Password)
    if (req.method === 'POST' && (action === 'google' || action === 'firebase')) {
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      const idToken = body && typeof body.idToken === 'string' ? body.idToken.trim() : '';
      if (!idToken) {
        return jsonResponse({ error: 'Missing Firebase sign-in token.' }, 400);
      }

      let identity;
      try {
        identity = await verifyFirebaseIdToken(idToken);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Sign-in verification failed.';
        return jsonResponse({ error: message }, 401);
      }

      let rows = await sql`
        SELECT id, email, display_name, auth_provider
        FROM users
        WHERE google_sub = ${identity.sub} OR id = ${identity.sub}
        LIMIT 1
      `;

      if (rows.length === 0) {
        const emailExisting = await sql`
          SELECT id, email, display_name, google_sub, auth_provider
          FROM users
          WHERE email = ${identity.email}
          LIMIT 1
        `;
        if (emailExisting.length > 0) {
          const existing = emailExisting[0] as Record<string, unknown>;
          if (!identity.emailVerified && existing.google_sub && existing.google_sub !== identity.sub) {
            return jsonResponse(
              {
                error:
                  'An account with this email already exists. Please sign in with Google or verify your email.',
              },
              409
            );
          }
          rows = await sql`
            UPDATE users
            SET google_sub = ${identity.sub},
                display_name = CASE WHEN display_name = '' THEN ${identity.name} ELSE display_name END,
                updated_at = NOW()
            WHERE id = ${String(existing.id)}
            RETURNING id, email, display_name, auth_provider
          `;
        } else {
          rows = await sql`
            INSERT INTO users (id, email, display_name, password_hash, google_sub, auth_provider)
            VALUES (${identity.sub}, ${identity.email}, ${identity.name}, ${null}, ${identity.sub}, ${identity.provider})
            RETURNING id, email, display_name, auth_provider
          `;
        }
      }

      const user = mapUserRow(rows[0] as Record<string, unknown>);
      const sessionToken = await createSessionForUser(user.id);

      return jsonResponse(
        { user, sessionToken },
        200,
        { 'Set-Cookie': buildSessionSetCookieHeader(sessionToken, req) }
      );
    }

    if (req.method === 'POST' && action === 'logout') {
      const { credentialSource, tokenHash } = await resolvePgSessionUser(req);
      if (!isMutationCsrfSafe(req, credentialSource)) {
        return jsonResponse({ error: 'Invalid request origin.' }, 403);
      }
      if (tokenHash) {
        await sql`DELETE FROM sessions WHERE token_hash = ${tokenHash}`;
      }
      return jsonResponse(
        { signedOut: true },
        200,
        { 'Set-Cookie': buildClearSessionCookieHeader(req) }
      );
    }

    return jsonResponse({ error: 'Auth endpoint not found.' }, 404);
  } catch (error) {
    console.error('Auth API error:', error);
    const message = error instanceof Error ? error.message : 'Authentication error.';
    return jsonResponse({ error: message }, 500);
  }
}

export const config: Config = {
  path: ['/api/auth', '/api/auth/*'],
};
