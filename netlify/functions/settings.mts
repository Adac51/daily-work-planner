import type { Config } from '@netlify/functions';
import { normalizeUserSettings } from '../../src/utils/syncErrors.ts';
import { isMutationCsrfSafe } from './lib/auth.ts';
import { ensureDatabaseReady, getDb, mapSettingsRow, resolvePgSessionUser } from './lib/db.ts';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

export default async function handler(req: Request): Promise<Response> {
  try {
    await ensureDatabaseReady();
    const { user, credentialSource } = await resolvePgSessionUser(req);
    if (!user) {
      return jsonResponse({ error: 'Please sign in to access your settings.' }, 401);
    }
    if (!isMutationCsrfSafe(req, credentialSource)) {
      return jsonResponse({ error: 'Invalid request origin.' }, 403);
    }

    const { sql } = getDb();

    if (req.method === 'GET') {
      let rows = await sql`
        SELECT user_id, theme_mode, theme_palette, dark_mode, sound_enabled, sort_by, preferences, updated_at
        FROM user_settings
        WHERE user_id = ${user.id}
        LIMIT 1
      `;
      if (rows.length === 0) {
        const defaults = normalizeUserSettings(undefined);
        rows = await sql`
          INSERT INTO user_settings (user_id, theme_mode, theme_palette, dark_mode, sound_enabled, sort_by, preferences)
          VALUES (
            ${user.id},
            ${defaults.themeMode},
            ${defaults.themePalette},
            ${defaults.darkMode},
            ${defaults.soundEnabled},
            ${defaults.sortBy},
            CAST(${JSON.stringify(defaults.preferences)} AS jsonb)
          )
          ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
          RETURNING user_id, theme_mode, theme_palette, dark_mode, sound_enabled, sort_by, preferences, updated_at
        `;
      }
      return jsonResponse({ settings: mapSettingsRow(rows[0] as Record<string, unknown>) });
    }

    if (req.method === 'PUT' || req.method === 'PATCH') {
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
      }

      const existingRows = await sql`
        SELECT user_id, theme_mode, theme_palette, dark_mode, sound_enabled, sort_by, preferences, updated_at
        FROM user_settings
        WHERE user_id = ${user.id}
        LIMIT 1
      `;
      const existing = mapSettingsRow(existingRows[0] as Record<string, unknown> | undefined);

      const merged = normalizeUserSettings({
        themeMode: 'themeMode' in body ? body.themeMode : existing.themeMode,
        themePalette: 'themePalette' in body ? body.themePalette : existing.themePalette,
        darkMode: 'darkMode' in body ? body.darkMode : existing.darkMode,
        soundEnabled: 'soundEnabled' in body ? body.soundEnabled : existing.soundEnabled,
        sortBy: 'sortBy' in body ? body.sortBy : existing.sortBy,
        preferences:
          body.preferences && typeof body.preferences === 'object'
            ? {
                ...existing.preferences,
                ...(body.preferences as Record<string, unknown>),
                viewLayouts:
                  (body.preferences as Record<string, unknown>).viewLayouts &&
                  typeof (body.preferences as Record<string, unknown>).viewLayouts === 'object' &&
                  !Array.isArray((body.preferences as Record<string, unknown>).viewLayouts)
                    ? {
                        ...existing.preferences.viewLayouts,
                        ...((body.preferences as Record<string, unknown>).viewLayouts as Record<
                          string,
                          unknown
                        >),
                      }
                    : existing.preferences.viewLayouts,
                notificationMatrix:
                  (body.preferences as Record<string, unknown>).notificationMatrix &&
                  typeof (body.preferences as Record<string, unknown>).notificationMatrix === 'object'
                    ? {
                        ...existing.preferences.notificationMatrix,
                        ...((body.preferences as Record<string, unknown>).notificationMatrix as Record<
                          string,
                          unknown
                        >),
                      }
                    : existing.preferences.notificationMatrix,
              }
            : existing.preferences,
      });

      const savedRows = await sql`
        INSERT INTO user_settings (user_id, theme_mode, theme_palette, dark_mode, sound_enabled, sort_by, preferences, updated_at)
        VALUES (
          ${user.id},
          ${merged.themeMode},
          ${merged.themePalette},
          ${merged.darkMode},
          ${merged.soundEnabled},
          ${merged.sortBy},
          CAST(${JSON.stringify(merged.preferences)} AS jsonb),
          NOW()
        )
        ON CONFLICT (user_id) DO UPDATE SET
          theme_mode = EXCLUDED.theme_mode,
          theme_palette = EXCLUDED.theme_palette,
          dark_mode = EXCLUDED.dark_mode,
          sound_enabled = EXCLUDED.sound_enabled,
          sort_by = EXCLUDED.sort_by,
          preferences = EXCLUDED.preferences,
          updated_at = NOW()
        RETURNING user_id, theme_mode, theme_palette, dark_mode, sound_enabled, sort_by, preferences, updated_at
      `;

      return jsonResponse({ settings: mapSettingsRow(savedRows[0] as Record<string, unknown>) });
    }

    return jsonResponse({ error: 'Method not allowed.' }, 405);
  } catch (error) {
    console.error('Settings API error:', error);
    const message = error instanceof Error ? error.message : 'Unexpected settings error.';
    return jsonResponse({ error: message }, 500);
  }
}

export const config: Config = {
  path: ['/api/settings', '/api/settings/*'],
};
