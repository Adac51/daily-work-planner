import type { User } from 'firebase/auth';
import {
  sendFirebasePasswordReset,
  signInFirebaseEmail,
  signInWithGooglePopup,
  signOutFirebase,
  signUpFirebaseEmail,
} from '../lib/firebase';
import type { AuthProvider, AuthSessionResponse, AuthUser } from '../types/auth';

let inMemorySessionToken: string | null = null;

export function getSessionToken(): string | null {
  return inMemorySessionToken;
}

export function setSessionToken(token: string | null): void {
  inMemorySessionToken = token && token.trim() ? token.trim() : null;
}

export function clearSessionToken(): void {
  inMemorySessionToken = null;
}

export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'DailyWorkPlanner',
    ...(extra || {}),
  };
  if (inMemorySessionToken) {
    headers.Authorization = `Bearer ${inMemorySessionToken}`;
  }
  return headers;
}

export function mapFirebaseUserToAuthUser(fbUser: User): AuthUser {
  const hasGoogle = fbUser.providerData.some((p) => p.providerId === 'google.com');
  const authProvider: AuthProvider = hasGoogle ? 'google' : 'email';
  const email = fbUser.email || '';
  const fallbackName = email.includes('@') ? email.split('@')[0] : 'Planner User';
  return {
    id: fbUser.uid,
    email,
    displayName: fbUser.displayName || fallbackName,
    authProvider,
    emailVerified: fbUser.emailVerified,
  };
}

/**
 * Exchanges a verified Firebase Auth ID token for a Netlify Database session
 * so every task, subtask, setting, reminder state, and photo metadata record is
 * scoped strictly to the user's account ID in Netlify Database.
 */
export async function syncBackendSessionWithFirebaseUser(fbUser: User): Promise<AuthUser> {
  const idToken = await fbUser.getIdToken();
  const res = await fetch('/api/auth/firebase', {
    method: 'POST',
    credentials: 'include',
    headers: getAuthHeaders({
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }),
    body: JSON.stringify({ idToken }),
  });

  if (!res.ok) {
    let message = 'Could not connect to your Netlify Database account.';
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(message);
  }

  const data = (await res.json()) as AuthSessionResponse;
  if (data.sessionToken) {
    setSessionToken(data.sessionToken);
  }
  return data.user ?? mapFirebaseUserToAuthUser(fbUser);
}

export async function signUpWithEmail(input: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<AuthUser> {
  const { user } = await signUpFirebaseEmail(input);
  return await syncBackendSessionWithFirebaseUser(user);
}

export async function signInWithEmail(input: {
  email: string;
  password: string;
}): Promise<AuthUser> {
  const { user } = await signInFirebaseEmail(input);
  return await syncBackendSessionWithFirebaseUser(user);
}

export async function signInWithGoogle(): Promise<AuthUser> {
  const { user } = await signInWithGooglePopup();
  return await syncBackendSessionWithFirebaseUser(user);
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendFirebasePasswordReset(email);
}

export async function signOut(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders({ Accept: 'application/json' }),
    }).catch(() => {});
  } finally {
    clearSessionToken();
    await signOutFirebase().catch(() => {});
  }
}
