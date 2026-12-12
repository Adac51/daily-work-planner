import type { Config } from '@netlify/functions';
import type { AuthUser } from '../../src/types/auth.ts';
import {
  extractAuthCredentials,
  isMutationCsrfSafe,
  mapUserRow,
  verifyFirebaseIdToken,
} from './lib/auth.ts';
import { ensureDatabaseReady, getDb, resolvePgSessionUser } from './lib/db.ts';
import {
  buildClearGcalStateNonceCookieHeader,
  buildGcalStateNonceSetCookieHeader,
} from './lib/googleCalendarCrypto.ts';
import {
  completeGoogleCalendarCallback,
  createPgCalendarStoreAdapter,
  disconnectGoogleCalendarForUser,
  getGoogleCalendarPublicStatus,
  renderGoogleOAuthCallbackHtml,
  startGoogleCalendarConnect,
  syncGoogleCalendarForUser,
} from './lib/googleCalendarService.ts';

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...(extraHeaders || {}),
    },
  });
}

function htmlResponse(
  html: string,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(extraHeaders || {}),
    },
  });
}

async function resolveCalendarUser(req: Request): Promise<{
  user: AuthUser | null;
  credentialSource: 'bearer' | 'cookie' | null;
}> {
  const sessionResolved = await resolvePgSessionUser(req);
  if (sessionResolved.user) {
    return { user: sessionResolved.user, credentialSource: sessionResolved.credentialSource };
  }

  // Also allow verified Firebase ID token passed directly via Authorization: Bearer <idToken>
  const { token, source } = extractAuthCredentials(req);
  if (source === 'bearer' && token && token.split('.').length === 3) {
    try {
      const identity = await verifyFirebaseIdToken(token);
      const { sql } = getDb();
      const rows = await sql`
        SELECT id, email, display_name, auth_provider
        FROM users
        WHERE id = ${identity.sub} OR google_sub = ${identity.sub}
        LIMIT 1
      `;
      if (rows.length > 0) {
        return {
          user: mapUserRow(rows[0] as Record<string, unknown>),
          credentialSource: 'bearer',
        };
      }
      return {
        user: {
          id: identity.sub,
          email: identity.email,
          displayName: identity.name,
          authProvider: identity.provider,
        },
        credentialSource: 'bearer',
      };
    } catch {
      return { user: null, credentialSource: 'bearer' };
    }
  }

  return { user: null, credentialSource: sessionResolved.credentialSource };
}

function extractAction(reqUrl: string): string {
  const pathname = new URL(reqUrl).pathname.replace(/\/+$/, '');
  const match = pathname.match(/^\/api\/calendar\/google\/([^/]+)$/);
  return match ? match[1] : '';
}

export default async function handler(req: Request): Promise<Response> {
  try {
    await ensureDatabaseReady();
    const action = extractAction(req.url);
    const store = createPgCalendarStoreAdapter();

    // OAuth callback lands directly from Google without an Authorization header; verified via DB state + browser nonce cookie
    if (req.method === 'GET' && action === 'callback') {
      const outcome = await completeGoogleCalendarCallback(store, req);
      const clearCookie = buildClearGcalStateNonceCookieHeader(req);
      return htmlResponse(
        renderGoogleOAuthCallbackHtml(outcome.success, outcome.message),
        outcome.status,
        { 'Set-Cookie': clearCookie }
      );
    }

    const { user, credentialSource } = await resolveCalendarUser(req);
    if (!user) {
      return jsonResponse({ error: 'Please sign in to connect Google Calendar.' }, 401);
    }
    if (!isMutationCsrfSafe(req, credentialSource)) {
      return jsonResponse({ error: 'Invalid request origin.' }, 403);
    }

    if (req.method === 'GET' && action === 'status') {
      const status = await getGoogleCalendarPublicStatus(store, user.id);
      return jsonResponse(status);
    }

    if (req.method === 'GET' && action === 'connect') {
      const reqUrl = new URL(req.url);
      const wantsJson =
        reqUrl.searchParams.get('mode') === 'json' ||
        (req.headers.get('accept') || '').includes('application/json');

      let started;
      try {
        started = await startGoogleCalendarConnect(store, user.id, req);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Google Calendar OAuth is not configured.';
        return jsonResponse({ error: message }, 400);
      }

      const setCookie = buildGcalStateNonceSetCookieHeader(started.nonce, req);
      if (wantsJson) {
        return jsonResponse(
          { url: started.url, redirectUri: started.redirectUri },
          200,
          { 'Set-Cookie': setCookie }
        );
      }

      return new Response(null, {
        status: 302,
        headers: {
          Location: started.url,
          'Cache-Control': 'no-store',
          'Set-Cookie': setCookie,
        },
      });
    }

    if (req.method === 'POST' && action === 'sync') {
      try {
        const result = await syncGoogleCalendarForUser(store, user.id);
        return jsonResponse(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Google Calendar sync failed.';
        const status = await getGoogleCalendarPublicStatus(store, user.id);
        return jsonResponse({ error: message, status }, 400);
      }
    }

    if (req.method === 'POST' && action === 'disconnect') {
      const status = await disconnectGoogleCalendarForUser(store, user.id);
      return jsonResponse(status);
    }

    return jsonResponse({ error: 'Google Calendar endpoint not found.' }, 404);
  } catch (error) {
    console.error('Google Calendar API error:', error);
    const message = error instanceof Error ? error.message : 'Google Calendar request failed.';
    return jsonResponse({ error: message }, 500);
  }
}

export const config: Config = {
  path: [
    '/api/calendar/google/connect',
    '/api/calendar/google/callback',
    '/api/calendar/google/callback/',
    '/api/calendar/google/status',
    '/api/calendar/google/sync',
    '/api/calendar/google/disconnect',
  ],
};
