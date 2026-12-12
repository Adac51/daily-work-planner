import { Check, CheckCircle2, Eye, EyeOff, Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
} from '../api/authApi';
import type { AuthUser } from '../types/auth';

export type AuthMode = 'signin' | 'signup';

interface AuthScreenProps {
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  onAuthenticated: (user: AuthUser) => void;
  externalError?: string | null;
  onClearExternalError?: () => void;
}

const PREVIEW_CARDS = [
  {
    title: 'Finish Q3 budget',
    dateLabel: 'in 5 days',
    dateColor: 'text-[#6366F1]',
    project: 'Finance',
    priorityColor: '#EA5332',
  },
  {
    title: 'Schedule team sync',
    dateLabel: 'Thursday',
    dateColor: 'text-[#6366F1]',
    project: 'Work',
    priorityColor: '#F59E0B',
  },
  {
    title: 'Buy milk after work',
    dateLabel: 'Today',
    dateColor: 'text-[#16A34A]',
    project: 'Inbox',
    priorityColor: '#2563EB',
  },
];

export function AuthScreen({
  mode,
  onModeChange,
  onAuthenticated,
  externalError,
  onClearExternalError,
}: AuthScreenProps) {
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSending, setResetSending] = useState(false);

  const [legalDialog, setLegalDialog] = useState<'terms' | 'privacy' | null>(null);

  const isSignUp = mode === 'signup';
  const displayedError = errorMessage || externalError || null;

  // Guard against stuck Google popup spinner when popup is dismissed manually in embedded frames
  useEffect(() => {
    if (!googleSubmitting) return;
    let focusTimer: number | undefined;
    const scheduleClear = () => {
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        setGoogleSubmitting(false);
      }, 3500);
    };
    const handleFocus = () => {
      scheduleClear();
    };
    window.addEventListener('focus', handleFocus);
    const hardTimeout = window.setTimeout(() => {
      setGoogleSubmitting(false);
    }, 30000);
    return () => {
      window.removeEventListener('focus', handleFocus);
      window.clearTimeout(focusTimer);
      window.clearTimeout(hardTimeout);
    };
  }, [googleSubmitting]);

  const clearAlerts = () => {
    setErrorMessage(null);
    setInfoMessage(null);
    onClearExternalError?.();
  };

  const switchMode = (next: AuthMode) => {
    clearAlerts();
    setForgotOpen(false);
    onModeChange(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    clearAlerts();

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMessage('Please enter your email address.');
      return;
    }
    if (password.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }

    setGoogleSubmitting(false);
    setSubmitting(true);
    try {
      const user = isSignUp
        ? await signUpWithEmail({
            email: trimmedEmail,
            password,
            displayName: displayName.trim() || undefined,
          })
        : await signInWithEmail({
            email: trimmedEmail,
            password,
          });
      onAuthenticated(user);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (submitting || googleSubmitting) return;
    clearAlerts();
    setGoogleSubmitting(true);
    try {
      const user = await signInWithGoogle();
      onAuthenticated(user);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not complete Google Sign-In.');
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const handleSendReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = (resetEmail || email).trim();
    if (!target) {
      setErrorMessage('Enter your account email to reset your password.');
      return;
    }
    setResetSending(true);
    clearAlerts();
    try {
      await sendPasswordReset(target);
      setInfoMessage(`Password reset email sent to ${target}.`);
      setForgotOpen(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not send reset email.');
    } finally {
      setResetSending(false);
    }
  };

  return (
    <div className="grid min-h-screen grid-cols-1 bg-[#FEFDFC] text-[#1F1F1F] lg:grid-cols-2">
      {/* Left White Form Panel */}
      <div className="flex flex-col justify-between bg-white px-6 py-8 sm:px-12 lg:px-16 lg:py-10">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EA5332] text-white shadow-xs">
            <Check className="h-5 w-5 stroke-[2.5]" aria-hidden="true" />
          </div>
          <span className="text-lg font-bold tracking-tight text-[#1F1F1F]">
            Daily Work Planner
          </span>
        </div>

        <div className="mx-auto my-10 w-full max-w-[380px]">
          <h1 className="text-3xl font-bold tracking-tight text-[#1F1F1F]">
            {forgotOpen ? 'Reset your password' : isSignUp ? 'Create your account' : 'Welcome back!'}
          </h1>
          <p className="mt-1.5 text-sm text-[#6B7280]">
            {forgotOpen
              ? 'Enter your email and we will send a password reset link.'
              : isSignUp
                ? 'Start with a clean planner synced across your devices.'
                : 'Sign in to access your tasks, projects, and reminders.'}
          </p>

          {displayedError && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-[#EA5332]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-sm font-medium text-[#B91C1C]"
            >
              {displayedError}
            </div>
          )}

          {infoMessage && (
            <div
              role="status"
              className="mt-5 flex items-center gap-2 rounded-lg border border-[#16A34A]/30 bg-[#F0FDF4] px-3.5 py-2.5 text-sm font-medium text-[#15803D]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{infoMessage}</span>
            </div>
          )}

          <div className="mt-6">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={submitting || googleSubmitting}
              data-testid="google-signin-button"
              className="flex min-h-[46px] w-full items-center justify-center gap-3 rounded-lg border border-[#E6E1DA] bg-white px-4 py-2.5 text-sm font-semibold text-[#1F1F1F] transition-colors hover:bg-[#FAF8F5] disabled:opacity-60"
            >
              {googleSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#6B7280]" />
              ) : (
                <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
              )}
              <span>Continue with Google</span>
            </button>
          </div>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#EFECE6]" />
            <span className="text-xs font-medium text-[#9CA3AF]">or</span>
            <div className="h-px flex-1 bg-[#EFECE6]" />
          </div>

          {forgotOpen ? (
            <form onSubmit={handleSendReset} className="space-y-4">
              <div>
                <label htmlFor="reset-email" className="mb-1 block text-xs font-medium text-[#4B5563]">
                  Email address
                </label>
                <input
                  id="reset-email"
                  type="email"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="Enter your email..."
                  className="min-h-[44px] w-full rounded-lg border border-[#E6E1DA] bg-[#F7F6F3] px-3.5 py-2 text-sm text-[#1F1F1F] outline-none focus:border-[#EA5332] focus:bg-white"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    clearAlerts();
                    setForgotOpen(false);
                  }}
                  className="min-h-[44px] flex-1 rounded-lg border border-[#E6E1DA] bg-white px-4 text-sm font-medium text-[#4B5563] hover:bg-[#FAF8F5]"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={resetSending}
                  className="min-h-[44px] flex-1 rounded-lg bg-[#EA5332] px-4 text-sm font-semibold text-white hover:bg-[#D44626] disabled:opacity-60"
                >
                  {resetSending ? 'Sending...' : 'Reset password'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {isSignUp && (
                <div>
                  <label htmlFor="auth-name" className="mb-1 block text-xs font-medium text-[#4B5563]">
                    Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Enter your name..."
                    className="min-h-[44px] w-full rounded-lg border border-[#E6E1DA] bg-[#F7F6F3] px-3.5 py-2 text-sm text-[#1F1F1F] outline-none focus:border-[#EA5332] focus:bg-white"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="mb-1 block text-xs font-medium text-[#4B5563]">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email..."
                  className="min-h-[44px] w-full rounded-lg border border-[#E6E1DA] bg-[#F7F6F3] px-3.5 py-2 text-sm text-[#1F1F1F] outline-none focus:border-[#EA5332] focus:bg-white"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="mb-1 block text-xs font-medium text-[#4B5563]"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isSignUp ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password..."
                    className="min-h-[44px] w-full rounded-lg border border-[#E6E1DA] bg-[#F7F6F3] pl-3.5 pr-11 py-2 text-sm text-[#1F1F1F] outline-none focus:border-[#EA5332] focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[#6B7280] hover:text-[#1F1F1F]"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {isSignUp && (
                  <p className="mt-1.5 text-xs text-[#6B7280]">At least 6 characters</p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#EA5332] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#D44626] disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{isSignUp ? 'Sign up' : 'Log in'}</span>
              </button>

              {!isSignUp && (
                <div className="text-left">
                  <button
                    type="button"
                    onClick={() => {
                      clearAlerts();
                      setResetEmail(email);
                      setForgotOpen(true);
                    }}
                    className="text-xs font-medium text-[#6B7280] underline decoration-[#D1D5DB] underline-offset-2 hover:text-[#1F1F1F]"
                  >
                    Forgot your password?
                  </button>
                </div>
              )}
            </form>
          )}

          <p className="mt-5 text-xs leading-relaxed text-[#6B7280]">
            By continuing with Google or Email, you agree to our{' '}
            <button
              type="button"
              onClick={() => setLegalDialog('terms')}
              className="underline hover:text-[#1F1F1F]"
            >
              Terms of Service
            </button>{' '}
            and{' '}
            <button
              type="button"
              onClick={() => setLegalDialog('privacy')}
              className="underline hover:text-[#1F1F1F]"
            >
              Privacy Policy
            </button>
            .
          </p>

          <div className="mt-6 border-t border-[#EFECE6] pt-5 text-center text-sm text-[#4B5563]">
            {isSignUp ? (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="font-semibold text-[#EA5332] underline underline-offset-2 hover:text-[#D44626]"
                >
                  Log in
                </button>
              </>
            ) : (
              <>
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className="font-semibold text-[#EA5332] underline underline-offset-2 hover:text-[#D44626]"
                >
                  Sign up
                </button>
              </>
            )}
          </div>
        </div>

        <p className="text-xs text-[#9CA3AF]">
          Your tasks &amp; settings sync directly with your Netlify Database account.
        </p>
      </div>

      {/* Right Pale Cream Showcase Panel */}
      <div className="hidden items-center justify-center bg-[#FBF6F0] p-10 lg:flex">
        <div className="w-full max-w-[440px]">
          <div className="rounded-3xl bg-[#FDECE6]/75 p-7 shadow-xs">
            <div className="space-y-3.5">
              {PREVIEW_CARDS.map((card, idx) => (
                <div
                  key={card.title}
                  className={`flex items-start gap-3 rounded-2xl border border-[#EFE7DF] bg-white px-4 py-3.5 shadow-sm transition-transform ${
                    idx === 1 ? 'translate-x-3' : idx === 2 ? '-translate-x-2' : ''
                  }`}
                >
                  <span
                    className="mt-0.5 h-5 w-5 shrink-0 rounded-full border-2"
                    style={{ borderColor: card.priorityColor }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#1F1F1F]">{card.title}</p>
                    <p className="mt-1 flex items-center gap-1.5 text-xs">
                      <span className="text-[#6B7280]">{card.project}</span>
                      <span className="text-[#D1D5DB]">·</span>
                      <span className={`font-medium ${card.dateColor}`}>{card.dateLabel}</span>
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <p className="mt-6 text-center text-sm font-medium text-[#6B7280]">
            Plan your work, calm your day — across desktop and phone.
          </p>
        </div>
      </div>

      {legalDialog && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#1F1F1F]">
                {legalDialog === 'terms' ? 'Terms of Service' : 'Privacy Policy'}
              </h2>
              <button
                type="button"
                onClick={() => setLegalDialog(null)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F0EC]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[#4B5563]">
              {legalDialog === 'terms'
                ? 'Daily Work Planner stores only the tasks, subtasks, attachments, and settings you create under your account ID. You can sign out or delete tasks at any time.'
                : 'Your tasks and settings are isolated strictly to your signed-in account ID in Netlify Database. Uploaded photos are stored privately for your account only.'}
            </p>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setLegalDialog(null)}
                className="rounded-lg bg-[#EA5332] px-4 py-2 text-sm font-semibold text-white hover:bg-[#D44626]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
