import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPhotoUrl,
  getCameraErrorMessage,
  isCameraPermissionDeniedError,
} from './camera';

test('getCameraErrorMessage returns required permission denied copy', () => {
  const notAllowed = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
  assert.equal(isCameraPermissionDeniedError(notAllowed), true);
  assert.equal(
    getCameraErrorMessage(notAllowed),
    'Camera permission denied. Allow camera or use Upload Photo instead.'
  );

  const legacyDenied = Object.assign(new Error('User denied'), { name: 'PermissionDeniedError' });
  assert.equal(
    getCameraErrorMessage(legacyDenied),
    'Camera permission denied. Allow camera or use Upload Photo instead.'
  );

  const securityErr = Object.assign(new Error('Blocked by policy'), { name: 'SecurityError' });
  assert.equal(
    getCameraErrorMessage(securityErr),
    'Camera permission denied. Allow camera or use Upload Photo instead.'
  );
});

test('getCameraErrorMessage handles missing or busy camera', () => {
  const notFound = Object.assign(new Error('Requested device not found'), {
    name: 'NotFoundError',
  });
  assert.equal(
    getCameraErrorMessage(notFound),
    'No camera found on this device. Use Upload Photo instead.'
  );

  const busy = Object.assign(new Error('Could not start video source'), {
    name: 'NotReadableError',
  });
  assert.equal(
    getCameraErrorMessage(busy),
    'Camera is currently busy or unavailable. Use Upload Photo instead.'
  );
});

test('buildPhotoUrl resolves stored photoUrl or falls back to photoKey path', () => {
  assert.equal(buildPhotoUrl('photo-123.jpg', null), '/api/photos/photo-123.jpg');
  assert.equal(
    buildPhotoUrl('photo-123.jpg', '/api/photos/photo-123.jpg'),
    '/api/photos/photo-123.jpg'
  );
  assert.equal(buildPhotoUrl(null, null), null);
});
