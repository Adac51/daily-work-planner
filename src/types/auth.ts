export type AuthProvider = 'email' | 'google';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  authProvider: AuthProvider;
  emailVerified?: boolean;
}

export interface AuthSessionResponse {
  user: AuthUser | null;
  sessionToken?: string;
}
