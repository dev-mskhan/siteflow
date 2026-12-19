// apps/server/src/lib/email-normalizer.ts
// Normalizes email addresses to prevent trial abuse via email aliases

/**
 * Normalizes an email address for trial eligibility checks.
 * - Converts to lowercase
 * - Removes dots from Gmail addresses (user.name@gmail.com → username@gmail.com)
 * - Strips Gmail plus aliases (user+test@gmail.com → user@gmail.com)
 */
export function normalizeEmail(email: string): string {
  const lower = email.toLowerCase().trim();
  const [localPart, domain] = lower.split('@');

  if (!localPart || !domain) {
    return lower;
  }

  // Gmail-specific normalization
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    // Remove dots and plus aliases
    const normalized = localPart.replace(/\./g, '').split('+')[0];
    return `${normalized}@gmail.com`;
  }

  // For other providers, just strip plus aliases
  const withoutAlias = localPart.split('+')[0];
  return `${withoutAlias}@${domain}`;
}

/**
 * Common disposable email domains to block.
 * This is a minimal list - expand as needed.
 */
const DISPOSABLE_DOMAINS = new Set([
  'tempmail.com',
  'throwaway.email',
  '10minutemail.com',
  'guerrillamail.com',
  'mailinator.com',
  'maildrop.cc',
  'temp-mail.org',
  'yopmail.com',
  'fakeinbox.com',
]);

/**
 * Checks if an email domain is likely disposable/temporary.
 */
export function isDisposableEmail(email: string): boolean {
  const domain = email.toLowerCase().split('@')[1];
  return domain ? DISPOSABLE_DOMAINS.has(domain) : false;
}
