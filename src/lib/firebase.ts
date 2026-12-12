import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

/**
 * Firebase is used STRICTLY for authentication (login only).
 * Zero Firestore or Firebase database storage is initialized or used anywhere in the app.
 */
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(app);

function formatFirebaseCodeMessage(err: unknown, fallback: string): { code: string; message: string } {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const message =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message)
      : fallback;
  return { code, message };
}

function mapFirebaseAuthError(err: unknown, fallback: string): Error {
  const { code, message } = formatFirebaseCodeMessage(err, fallback);
  const codeSuffix = code ? ` [${code}]` : '';

  if (code === 'auth/email-already-in-use') {
    return new Error(`Account already exists — sign in instead.${codeSuffix}`);
  }
  if (code === 'auth/invalid-email') {
    return new Error(`Please enter a valid email address.${codeSuffix}`);
  }
  if (code === 'auth/weak-password') {
    return new Error(`Password must be at least 6 characters.${codeSuffix}`);
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return new Error(`Wrong email or password.${codeSuffix}`);
  }
  if (code === 'auth/too-many-requests') {
    return new Error(`Too many sign-in attempts. Please wait a moment and try again.${codeSuffix}`);
  }
  if (code === 'auth/network-request-failed') {
    return new Error(`Network error — check your internet connection and try again.${codeSuffix}`);
  }
  if (code === 'auth/operation-not-allowed') {
    return new Error(`Email/password sign-in is not enabled in Firebase Console yet ${codeSuffix}`);
  }
  if (code) {
    return new Error(`${message} (${code})`);
  }
  return err instanceof Error ? err : new Error(fallback);
}

export async function signInWithGooglePopup(): Promise<{ user: User; idToken: string }> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const credential = await signInWithPopup(firebaseAuth, provider);
    const idToken = await credential.user.getIdToken(true);
    return { user: credential.user, idToken };
  } catch (err) {
    const { code, message } = formatFirebaseCodeMessage(err, 'Could not complete Google Sign-In.');
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Google sign-in was cancelled.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(`Pop-up was blocked by your browser. Please allow pop-ups and try again. [${code}]`);
    }
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      throw new Error(
        `Domain "${host}" is not listed under Firebase Console -> Authentication -> Settings -> Authorized domains. (${code}: ${message})`
      );
    }
    throw mapFirebaseAuthError(err, 'Could not complete Google Sign-In.');
  }
}

export async function signUpFirebaseEmail(input: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ user: User; idToken: string }> {
  try {
    const credential = await createUserWithEmailAndPassword(
      firebaseAuth,
      input.email.trim(),
      input.password
    );
    const cleanName = input.displayName?.trim();
    if (cleanName) {
      await updateProfile(credential.user, { displayName: cleanName }).catch(() => {});
    }
    const idToken = await credential.user.getIdToken(true);
    return { user: credential.user, idToken };
  } catch (err) {
    throw mapFirebaseAuthError(err, 'Could not create your account.');
  }
}

export async function signInFirebaseEmail(input: {
  email: string;
  password: string;
}): Promise<{ user: User; idToken: string }> {
  try {
    const credential = await signInWithEmailAndPassword(
      firebaseAuth,
      input.email.trim(),
      input.password
    );
    const idToken = await credential.user.getIdToken(true);
    return { user: credential.user, idToken };
  } catch (err) {
    throw mapFirebaseAuthError(err, 'Invalid email or password.');
  }
}

export async function sendFirebasePasswordReset(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(firebaseAuth, email.trim());
  } catch (err) {
    throw mapFirebaseAuthError(err, 'Could not send password reset email.');
  }
}

export async function signOutFirebase(): Promise<void> {
  await firebaseSignOut(firebaseAuth);
}
