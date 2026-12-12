const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  if (!email || email.length > 254) return false;
  return EMAIL_REGEX.test(email);
}

export function validatePassword(raw: unknown): { valid: boolean; error?: string; password: string } {
  if (typeof raw !== 'string') {
    return { valid: false, error: 'Password is required.', password: '' };
  }
  if (raw.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters long.', password: '' };
  }
  if (raw.length > 128) {
    return { valid: false, error: 'Password must be 128 characters or fewer.', password: '' };
  }
  return { valid: true, password: raw };
}

export function normalizeDisplayName(raw: unknown, email: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().slice(0, 80);
    if (trimmed.length > 0) return trimmed;
  }
  const localPart = email.split('@')[0] || 'Planner User';
  return localPart.slice(0, 80);
}

export function validateSignupInput(input: {
  email?: unknown;
  password?: unknown;
  displayName?: unknown;
}):
  | { valid: true; email: string; password: string; displayName: string }
  | { valid: false; error: string } {
  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  const passwordResult = validatePassword(input.password);
  if (!passwordResult.valid) {
    return { valid: false, error: passwordResult.error || 'Invalid password.' };
  }
  const displayName = normalizeDisplayName(input.displayName, email);
  return {
    valid: true,
    email,
    password: passwordResult.password,
    displayName,
  };
}
