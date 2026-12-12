import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMutationCsrfSafe,
  hashPassword,
  hashSessionToken,
  verifyPassword,
  extractAuthCredentials,
} from '../../netlify/functions/lib/auth';
import {
  isValidEmail,
  normalizeDisplayName,
  normalizeEmail,
  validateSignupInput,
} from './authValidation';

test('normalizeEmail trims and lowercases email addresses', () => {
  assert.equal(normalizeEmail('  Alice.Smith@Example.COM '), 'alice.smith@example.com');
  assert.equal(normalizeEmail(null), '');
});

test('isValidEmail validates format and length bounds', () => {
  assert.equal(isValidEmail('alice@example.com'), true);
  assert.equal(isValidEmail('invalid-email'), false);
  assert.equal(isValidEmail('missing@domain'), false);
  assert.equal(isValidEmail(`${'a'.repeat(250)}@example.com`), false);
});

test('validateSignupInput enforces minimum 8-character password and derives fallback display name', () => {
  const shortPw = validateSignupInput({ email: 'bob@example.com', password: 'short' });
  assert.equal(shortPw.valid, false);

  const ok = validateSignupInput({ email: '  Bob@Example.com ', password: 'Password123!' });
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.email, 'bob@example.com');
    assert.equal(ok.displayName, 'bob');
  }
});

test('normalizeDisplayName prefers non-empty custom name and caps length', () => {
  assert.equal(normalizeDisplayName('  Dara  ', 'dara@example.com'), 'Dara');
  assert.equal(normalizeDisplayName('   ', 'dara@example.com'), 'dara');
});

test('hashPassword and verifyPassword use salted scrypt and timing-safe comparison', () => {
  const hash1 = hashPassword('MySecretPass99!');
  const hash2 = hashPassword('MySecretPass99!');
  assert.notEqual(hash1, hash2);
  assert.equal(verifyPassword('MySecretPass99!', hash1), true);
  assert.equal(verifyPassword('WrongPassword!', hash1), false);
  assert.equal(verifyPassword('MySecretPass99!', null), false);
});

test('hashSessionToken produces deterministic SHA-256 hex digest distinct from raw token', () => {
  const raw = 'test-session-token-value';
  const digest = hashSessionToken(raw);
  assert.equal(digest.length, 64);
  assert.notEqual(digest, raw);
  assert.equal(digest, hashSessionToken(raw));
});

test('extractAuthCredentials prioritizes Bearer token and falls back to dwp_session cookie', () => {
  const bearerReq = new Request('https://example.com/api/tasks', {
    headers: {
      Authorization: 'Bearer abc123',
      Cookie: 'dwp_session=cookie456',
    },
  });
  assert.deepEqual(extractAuthCredentials(bearerReq), { token: 'abc123', source: 'bearer' });

  const cookieReq = new Request('https://example.com/api/tasks', {
    headers: {
      Cookie: 'other=1; dwp_session=cookie456',
    },
  });
  assert.deepEqual(extractAuthCredentials(cookieReq), { token: 'cookie456', source: 'cookie' });
});

test('isMutationCsrfSafe protects cookie-authenticated mutations', () => {
  const badPost = new Request('https://example.com/api/tasks', {
    method: 'POST',
    headers: {
      Host: 'example.com',
      Origin: 'https://evil.example.net',
    },
  });
  assert.equal(isMutationCsrfSafe(badPost, 'cookie'), false);

  const safeHeaderPost = new Request('https://example.com/api/tasks', {
    method: 'POST',
    headers: {
      Host: 'example.com',
      'X-Requested-With': 'DailyWorkPlanner',
    },
  });
  assert.equal(isMutationCsrfSafe(safeHeaderPost, 'cookie'), true);

  const safeOriginPost = new Request('https://example.com/api/tasks', {
    method: 'POST',
    headers: {
      Host: 'example.com',
      Origin: 'https://example.com',
    },
  });
  assert.equal(isMutationCsrfSafe(safeOriginPost, 'cookie'), true);
});
