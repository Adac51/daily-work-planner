import { getStore } from '@netlify/blobs';
import type { Config } from '@netlify/functions';
import crypto from 'node:crypto';
import { isMutationCsrfSafe } from './lib/auth.ts';
import { ensureDatabaseReady, getDb, resolvePgSessionUser } from './lib/db.ts';

const ALLOWED_MIME_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function inferMimeFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return '';
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_THUMB_BYTES = 512 * 1024;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

function extractPhotoKey(reqUrl: string): string | null {
  const url = new URL(reqUrl);
  const match = url.pathname.match(/^\/api\/photos\/([^/]+)$/);
  if (!match) return null;
  const key = decodeURIComponent(match[1]);
  return /^[a-zA-Z0-9._-]+$/.test(key) ? key : null;
}

export default async function handler(req: Request): Promise<Response> {
  try {
    await ensureDatabaseReady();
    const { user, credentialSource } = await resolvePgSessionUser(req);
    if (!user) {
      return jsonResponse({ error: 'Please sign in to access photos.' }, 401);
    }
    if (!isMutationCsrfSafe(req, credentialSource)) {
      return jsonResponse({ error: 'Invalid request origin.' }, 403);
    }

    const { sql } = getDb();
    const store = getStore({ name: 'task-photos', consistency: 'strong' });
    const reqUrl = new URL(req.url);
    const photoKey = extractPhotoKey(req.url);

    if (req.method === 'POST' && !photoKey) {
      const contentTypeHeader = req.headers.get('content-type') || '';
      let buffer: ArrayBuffer;
      let mimeType: string;
      let thumbBuffer: ArrayBuffer | null = null;
      let thumbMimeType: string | null = null;

      if (contentTypeHeader.includes('multipart/form-data')) {
        const formData = await req.formData();
        const fileEntry = formData.get('file');
        if (!(fileEntry instanceof File)) {
          return jsonResponse({ error: 'Please select an image file to upload.' }, 400);
        }
        let rawMime = fileEntry.type.toLowerCase();
        if (!rawMime || rawMime === 'application/octet-stream') {
          rawMime = inferMimeFromFilename(fileEntry.name || '');
        }
        mimeType = rawMime;
        if (!ALLOWED_MIME_TYPES[mimeType]) {
          return jsonResponse({ error: 'Only JPG, PNG, WebP, or GIF images are supported.' }, 400);
        }
        if (fileEntry.size === 0) {
          return jsonResponse({ error: 'Uploaded photo is empty.' }, 400);
        }
        if (fileEntry.size > MAX_FILE_BYTES) {
          return jsonResponse({ error: 'Photo must be 5 MB or smaller.' }, 400);
        }
        buffer = await fileEntry.arrayBuffer();

        const thumbEntry = formData.get('thumbnail');
        if (thumbEntry instanceof File && thumbEntry.size > 0 && thumbEntry.size <= MAX_THUMB_BYTES) {
          const candidateMime = thumbEntry.type.toLowerCase() || inferMimeFromFilename(thumbEntry.name || '');
          if (ALLOWED_MIME_TYPES[candidateMime]) {
            thumbBuffer = await thumbEntry.arrayBuffer();
            thumbMimeType = candidateMime;
          }
        }
      } else {
        mimeType = (req.headers.get('x-photo-mime') || contentTypeHeader).split(';')[0].trim().toLowerCase();
        if (!ALLOWED_MIME_TYPES[mimeType]) {
          return jsonResponse({ error: 'Only JPG, PNG, WebP, or GIF images are supported.' }, 400);
        }
        buffer = await req.arrayBuffer();
        if (buffer.byteLength === 0) {
          return jsonResponse({ error: 'Uploaded photo is empty.' }, 400);
        }
        if (buffer.byteLength > MAX_FILE_BYTES) {
          return jsonResponse({ error: 'Photo must be 5 MB or smaller.' }, 400);
        }
      }

      const ext = ALLOWED_MIME_TYPES[mimeType];
      const generatedKey = `photo-${crypto.randomUUID()}.${ext}`;
      await store.set(generatedKey, buffer, {
        metadata: { contentType: mimeType, userId: user.id },
      });
      if (thumbBuffer && thumbMimeType) {
        await store.set(`thumb-${generatedKey}`, thumbBuffer, {
          metadata: { contentType: thumbMimeType, userId: user.id },
        });
      }
      await sql`
        INSERT INTO photos (key, user_id, mime_type)
        VALUES (${generatedKey}, ${user.id}, ${mimeType})
      `;

      const photoUrl = `/api/photos/${encodeURIComponent(generatedKey)}`;
      return jsonResponse({ photoKey: generatedKey, photoMime: mimeType, photoUrl }, 201);
    }

    if (req.method === 'GET' && photoKey) {
      const owned = await sql`
        SELECT key FROM photos WHERE key = ${photoKey} AND user_id = ${user.id} LIMIT 1
      `;
      if (owned.length === 0) {
        return jsonResponse({ error: 'Photo not found.' }, 404);
      }

      const wantThumb = reqUrl.searchParams.get('variant') === 'thumb';
      let entry = wantThumb
        ? await store.getWithMetadata(`thumb-${photoKey}`, { type: 'arrayBuffer' })
        : null;
      if (!entry || !entry.data) {
        entry = await store.getWithMetadata(photoKey, { type: 'arrayBuffer' });
      }
      if (!entry || !entry.data) {
        return jsonResponse({ error: 'Photo not found.' }, 404);
      }
      if (entry.metadata?.userId && entry.metadata.userId !== user.id) {
        return jsonResponse({ error: 'Photo not found.' }, 404);
      }

      const contentType =
        typeof entry.metadata?.contentType === 'string' && entry.metadata.contentType.startsWith('image/')
          ? entry.metadata.contentType
          : 'image/jpeg';

      return new Response(entry.data, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
        },
      });
    }

    if (req.method === 'DELETE' && photoKey) {
      const owned = await sql`
        SELECT key FROM photos WHERE key = ${photoKey} AND user_id = ${user.id} LIMIT 1
      `;
      if (owned.length === 0) {
        return jsonResponse({ error: 'Photo not found.' }, 404);
      }

      await store.delete(photoKey);
      await store.delete(`thumb-${photoKey}`);
      await sql`DELETE FROM photos WHERE key = ${photoKey} AND user_id = ${user.id}`;
      await sql`
        UPDATE tasks
        SET photo_key = NULL, photo_mime = NULL, photo_url = NULL, updated_at = NOW()
        WHERE photo_key = ${photoKey} AND user_id = ${user.id}
      `;
      return jsonResponse({ deleted: photoKey });
    }

    return jsonResponse({ error: 'Method not allowed.' }, 405);
  } catch (error) {
    console.error('Photos API error:', error);
    const message = error instanceof Error ? error.message : 'Unexpected photo storage error.';
    return jsonResponse({ error: message }, 500);
  }
}

export const config: Config = {
  path: ['/api/photos', '/api/photos/*'],
};
