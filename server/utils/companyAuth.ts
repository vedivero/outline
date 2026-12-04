import { addDays, addMonths } from "date-fns";
import { isEmail } from "validator";
import env from "@server/env";
import { DomainNotAllowedError } from "@server/errors";

/**
 * Authentication providers that remain available in company sign-in mode.
 */
export const CompanyAuthProviders = ["email", "passkeys"];

/**
 * Whether company sign-in mode is enabled with the ALLOWED_EMAIL_DOMAINS
 * environment variable.
 *
 * @returns true if sign-in is limited to the configured email domains.
 */
export function isCompanyMode(): boolean {
  return !!env.ALLOWED_EMAIL_DOMAINS?.length;
}

/**
 * Whether an email address may be used in this installation. When company
 * sign-in mode is off every valid address is allowed.
 *
 * @param email the email address to check.
 * @returns true if the address is allowed.
 */
export function isCompanyEmail(email: string): boolean {
  if (!isCompanyMode()) {
    return true;
  }

  const normalized = email.trim().toLowerCase();
  if (!isEmail(normalized)) {
    return false;
  }

  const domain = normalized.slice(normalized.lastIndexOf("@") + 1);
  return !!env.ALLOWED_EMAIL_DOMAINS?.includes(domain);
}

/**
 * Throws when an email address is not allowed in this installation.
 *
 * @param email the email address to check.
 * @throws DomainNotAllowedError if the domain is not allowed.
 */
export function assertCompanyEmail(email: string): void {
  if (!isCompanyEmail(email)) {
    throw DomainNotAllowedError();
  }
}

/**
 * Whether an authentication provider may be used for sign-in.
 *
 * @param provider the authentication provider id, for example "google".
 * @returns true if the provider is allowed.
 */
export function isAllowedAuthProvider(provider: string): boolean {
  return !isCompanyMode() || CompanyAuthProviders.includes(provider);
}

/**
 * Returns when a sign-in session that starts now expires, from the
 * SESSION_DURATION_DAYS environment variable, or three months by default.
 *
 * @param now the time the session starts.
 * @returns the expiry date of the session.
 */
export function getSessionExpiry(now: Date = new Date()): Date {
  if (env.SESSION_DURATION_DAYS) {
    return addDays(now, env.SESSION_DURATION_DAYS);
  }

  return addMonths(now, 3);
}
