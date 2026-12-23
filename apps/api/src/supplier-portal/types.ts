// The supplier portal's names and limits. A portal account is a supplier
// contact's own sign-in, kept apart from the people of the workspace.

export const SUPPLIER_PORTAL_ACCOUNT_RECORD_TYPE =
  "supplier_portal_account" as const;

/** A new invite works this long; a resend replaces it. */
export const INVITE_DAYS = 7;
/** A session ends this long after signing in, however busy. */
export const SESSION_DAYS = 7;
/** A session that sits unused this long ends sooner. */
export const SESSION_IDLE_HOURS = 12;
/** Only one write of `lastSeenAt` per session in this time. */
export const SEEN_EVERY_MS = 5 * 60 * 1000;
/** Sessions one account may hold; signing in again ends the oldest. */
export const MAX_SESSIONS = 5;
/**
 * Wrong passwords within LOCK_MINUTES before the account locks for as long.
 * Far above what one address may try in that time (the sign-in limits in
 * public.ts), so nobody locks a supplier out from a single address.
 */
export const MAX_FAILED_ATTEMPTS = 50;
export const LOCK_MINUTES = 15;
export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 256;
/**
 * Accounts of one email that a sign-in without a chosen company checks, the
 * most recently used first. Accepting an invite counts as use.
 */
export const MAX_ACCOUNTS_PER_EMAIL = 50;
export const MAX_LIST = 200;

/**
 * Published after a portal account changes, and after a sign-in. Ids only:
 * never an email, a token, an address or a password.
 */
export const SUPPLIER_PORTAL_EVENTS = [
  "supplier_portal.invited",
  "supplier_portal.activated",
  "supplier_portal.disabled",
  "supplier_portal.enabled",
  "supplier_portal.signed_out",
  "supplier_portal.signed_in",
] as const;
export type SupplierPortalEventName = (typeof SUPPLIER_PORTAL_EVENTS)[number];
export type SupplierPortalEvent = {
  workspaceId: string;
  accountId: string;
  supplierId: string;
  /** The member who did it; null for the supplier contact. */
  userId: string | null;
};

/** The workspace's portal switch changed. */
export const SUPPLIER_PORTAL_SETTINGS_EVENT =
  "supplier_portal.settings_changed" as const;
export type SupplierPortalSettingsEvent = {
  workspaceId: string;
  userId: string;
  changed: string[];
};

export const ACCOUNT_NOT_FOUND = "Portal account not found";
/** Every sign-in that can't go ahead, whatever the reason. */
export const SIGN_IN_REFUSED = "The email or password is wrong";
/** Every session that can't be used, whatever the reason. */
export const SESSION_REFUSED = "Sign in again";
/** Every invite that can't be used, whatever the reason. */
export const INVITE_UNAVAILABLE = "This invite isn't available";
/** Every record a portal account may not open, whatever the reason. */
export const RECORD_UNAVAILABLE = "Not found";
