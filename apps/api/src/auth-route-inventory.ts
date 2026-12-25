import type { OpenAPIHono } from "@hono/zod-openapi";

// The sign-in service answers every /api/auth/* route from its own handler
// (index.ts forwards /auth/*), so these have no createRoute of ours. This
// inventory lists, in the OpenAPI document, each route it serves that is not
// already described elsewhere (auth-openapi.ts for workspaces,
// desktop-sign-in-openapi.ts, GET /auth/get-session and GET /auth/device in
// index.ts). Routes the before hook closes (isClosedIdentityPath) answer 404
// and are left out. Bodies are left to the service's own reference at
// /api/auth/reference.
//
// tests/api-integration/openapi.test.ts compares this list with the routes
// the installed service generates, so an upgrade that adds or drops a route
// fails until the list is updated here.
//
// Listing a route changes nothing about how it is handled.

type Method = "get" | "post" | "put" | "patch" | "delete";

type AuthRoute = {
  method: Method;
  /** Under /api, as the OpenAPI document writes paths. */
  path: `/auth/${string}`;
  operationId: string;
  summary: string;
  description: string;
  tag?: string;
  /** Works without a signed-in session (security: []). */
  open?: true;
};

const SESSION_NOTE =
  " Needs a signed-in session; API keys and MCP tokens are refused.";

export const AUTH_ROUTES: AuthRoute[] = [
  // Sign-in, sign-up and sign-out
  {
    method: "post",
    path: "/auth/sign-in/email",
    operationId: "authSignInEmail",
    summary: "Sign in with email and password",
    description:
      "Sign in with an email address and password and set the session cookie. Accounts with two-factor authentication get a twoFactorRedirect answer instead and finish with a code. Refused while local sign-in is off or another sign-in provider is required (instance admins keep password sign-in). Wrong passwords count toward a per-account lockout.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/sign-up/email",
    operationId: "authSignUpEmail",
    summary: "Sign up with email and password",
    description:
      "Create an account with an email address and password. Subject to the instance's registration policy (DISABLE_REGISTRATION, DISABLE_PASSWORD_REGISTRATION, allowed email domains, invitations) and the password rules.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/sign-in/social",
    operationId: "authSignInSocial",
    summary: "Start a social sign-in",
    description:
      "Start a sign-in with a configured provider (github, google or discord) and answer with the provider's authorization URL.",
    open: true,
  },
  {
    method: "get",
    path: "/auth/callback/{id}",
    operationId: "authSocialCallback",
    summary: "Social sign-in callback",
    description:
      "Where a social provider returns the browser after sign-in. Ends with a redirect to the web app.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/callback/{id}",
    operationId: "authSocialCallbackPost",
    summary: "Social sign-in callback (form post)",
    description:
      "The form-post variant of the social sign-in callback, for providers that return with a POST.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/sign-in/oauth2",
    operationId: "authSignInOAuth2",
    summary: "Start a custom OAuth or OIDC sign-in",
    description:
      "Start a sign-in with the instance's custom OAuth or OIDC provider and answer with its authorization URL.",
    open: true,
  },
  {
    method: "get",
    path: "/auth/oauth2/callback/{providerId}",
    operationId: "authOAuth2Callback",
    summary: "Custom OAuth or OIDC callback",
    description:
      "Where the custom OAuth or OIDC provider returns the browser after sign-in. Ends with a redirect to the web app.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/oauth2/link",
    operationId: "authLinkOAuth2Account",
    summary: "Link a custom OAuth account",
    description: `Link the custom OAuth or OIDC provider's account to the signed-in user.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/sign-in/anonymous",
    operationId: "authSignInAnonymous",
    summary: "Start a guest session",
    description:
      "Sign in as a guest without an account. Off when DISABLE_GUEST_ACCESS is set, before initial setup, or when registration or the login form is off; limited per IP.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/delete-anonymous-user",
    operationId: "authDeleteAnonymousUser",
    summary: "Delete a guest account",
    description: `Delete the signed-in guest account and its session.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/sign-in/magic-link",
    operationId: "authSignInMagicLink",
    summary: "Send a sign-in link",
    description:
      "Email a one-time sign-in link. Needs SMTP; not sent to accounts with two-factor authentication or while two-factor is required.",
    open: true,
  },
  {
    method: "get",
    path: "/auth/magic-link/verify",
    operationId: "authVerifyMagicLink",
    summary: "Open a sign-in link",
    description:
      "Where an emailed sign-in link lands: signs in and redirects to the web app.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/email-otp/send-verification-otp",
    operationId: "authSendEmailOtp",
    summary: "Send an email code",
    description:
      "Email a one-time code for signing in, verifying an address or resetting a password. Needs SMTP; limited per IP.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/email-otp/check-verification-otp",
    operationId: "authCheckEmailOtp",
    summary: "Check an email code",
    description: "Check whether an emailed code is valid without using it.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/email-otp/verify-email",
    operationId: "authVerifyEmailWithOtp",
    summary: "Verify an email address with a code",
    description: "Mark an email address as verified with an emailed code.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/sign-in/email-otp",
    operationId: "authSignInEmailOtp",
    summary: "Sign in with an email code",
    description:
      "Sign in with an emailed one-time code. The default sign-in when SMTP is configured, unless DISABLE_EMAIL_OTP_SIGN_IN is set.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/email-otp/request-password-reset",
    operationId: "authRequestPasswordResetOtp",
    summary: "Request a password reset code",
    description: "Email a one-time code for resetting the password.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/forget-password/email-otp",
    operationId: "authForgetPasswordOtp",
    summary: "Request a password reset code (old path)",
    description:
      "The older path of POST /auth/email-otp/request-password-reset, kept for existing clients.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/email-otp/reset-password",
    operationId: "authResetPasswordOtp",
    summary: "Reset the password with a code",
    description:
      "Set a new password with an emailed reset code. Other sessions are signed out.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/email-otp/request-email-change",
    operationId: "authRequestEmailChangeOtp",
    summary: "Request an email change code",
    description: `Email a code to the new address before changing the account's email.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/email-otp/change-email",
    operationId: "authChangeEmailOtp",
    summary: "Change the email with a code",
    description: `Change the account's email once the code sent to the new address is entered. The old address gets a notice and other sessions are signed out.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/sign-out",
    operationId: "authSignOut",
    summary: "Sign out",
    description: "End the current session and clear its cookies.",
  },
  {
    method: "post",
    path: "/auth/handoff/redeem",
    operationId: "authRedeemSignInHandoff",
    summary: "Finish a cross-site sign-in",
    description:
      "With the web app and API on different sites, a SAML or OAuth sign-in ends by sending the browser to the web app with a one-time code; the web app redeems it here for its session.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/device/code",
    operationId: "authRequestDeviceCode",
    summary: "Request a device code",
    description:
      "Start the device authorization flow (RFC 8628) for an allowed client ID (DEVICE_AUTH_CLIENT_IDS) and get a device code and a user code.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/device/token",
    operationId: "authExchangeDeviceCode",
    summary: "Exchange a device code",
    description:
      "Poll with the device code until the user approves; then answers with a bearer access token.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/device/approve",
    operationId: "authApproveDevice",
    summary: "Approve a device",
    description: `Approve a pending device authorization by its user code.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/device/deny",
    operationId: "authDenyDevice",
    summary: "Deny a device",
    description: `Deny a pending device authorization by its user code.${SESSION_NOTE}`,
  },

  // Session, password and email
  {
    method: "post",
    path: "/auth/get-session",
    operationId: "authGetSessionPost",
    summary: "Get session (POST)",
    description:
      "The POST variant of GET /auth/get-session: the current session and user, or null when not signed in.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/update-session",
    operationId: "authUpdateSession",
    summary: "Update the session",
    description: `A session has no fields a caller may set, so this always answers 400.${SESSION_NOTE}`,
  },
  {
    method: "get",
    path: "/auth/list-sessions",
    operationId: "authListSessions",
    summary: "List sessions",
    description: `List the signed-in user's active sessions.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/revoke-session",
    operationId: "authRevokeSession",
    summary: "Revoke a session",
    description: `Sign out one of the user's sessions by its token.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/revoke-sessions",
    operationId: "authRevokeSessions",
    summary: "Revoke all sessions",
    description: `Sign out every session of the user, this one included.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/revoke-other-sessions",
    operationId: "authRevokeOtherSessions",
    summary: "Revoke other sessions",
    description: `Sign out every session of the user except this one.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/update-user",
    operationId: "authUpdateUser",
    summary: "Update the profile",
    description: `Update the signed-in user's name, image or preferences.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/delete-user",
    operationId: "authDeleteUser",
    summary: "Delete the account",
    description: `Delete the signed-in user's account and its data.${SESSION_NOTE}`,
  },
  {
    method: "get",
    path: "/auth/delete-user/callback",
    operationId: "authDeleteUserCallback",
    summary: "Confirm account deletion",
    description:
      "Where an emailed account deletion link lands: deletes the account its token names.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/change-password",
    operationId: "authChangePassword",
    summary: "Change the password",
    description: `Change the password with the current one; can sign out other sessions. Limited per IP.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/verify-password",
    operationId: "authVerifyPassword",
    summary: "Confirm the password",
    description: `Check the signed-in user's password before a sensitive action.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/request-password-reset",
    operationId: "authRequestPasswordReset",
    summary: "Request a password reset link",
    description:
      "Email a password reset link. Needs SMTP; answers the same whether or not the address has an account.",
    open: true,
  },
  {
    method: "get",
    path: "/auth/reset-password/{token}",
    operationId: "authOpenPasswordReset",
    summary: "Open a password reset link",
    description:
      "Where an emailed reset link lands: checks the token and redirects to the web app's reset page with it.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/reset-password",
    operationId: "authResetPassword",
    summary: "Reset the password",
    description:
      "Set a new password with a reset token. Other sessions are signed out and a lockout on the address is cleared.",
    open: true,
  },
  {
    method: "post",
    path: "/auth/change-email",
    operationId: "authChangeEmail",
    summary: "Change the email",
    description: `Start an email change by link; the current address confirms it first. The web app uses the code flow (POST /auth/email-otp/request-email-change) instead.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/send-verification-email",
    operationId: "authSendVerificationEmail",
    summary: "Send a verification email",
    description:
      "Not used by Margaya, which verifies addresses with emailed codes: always answers 400.",
    open: true,
  },
  {
    method: "get",
    path: "/auth/verify-email",
    operationId: "authVerifyEmail",
    summary: "Open a verification link",
    description:
      "Where an emailed verification link lands: marks the address verified and redirects to the web app.",
    open: true,
  },

  // Linked sign-in accounts and provider tokens
  {
    method: "get",
    path: "/auth/list-accounts",
    operationId: "authListAccounts",
    summary: "List linked accounts",
    description: `List the sign-in methods linked to the user (password, social and OAuth providers).${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/link-social",
    operationId: "authLinkSocialAccount",
    summary: "Link a social account",
    description: `Link a social provider's account to the signed-in user.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/unlink-account",
    operationId: "authUnlinkAccount",
    summary: "Unlink an account",
    description: `Remove a linked sign-in method; the last one can't be removed.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/refresh-token",
    operationId: "authRefreshProviderToken",
    summary: "Refresh a provider token",
    description: `Refresh the access token of a linked provider account.${SESSION_NOTE}`,
  },
  {
    method: "post",
    path: "/auth/get-access-token",
    operationId: "authGetProviderAccessToken",
    summary: "Get a provider access token",
    description: `Get a valid access token of a linked provider account, refreshing it when needed.${SESSION_NOTE}`,
  },
  {
    method: "get",
    path: "/auth/account-info",
    operationId: "authGetAccountInfo",
    summary: "Get provider account info",
    description: `The profile a linked provider reports for the user.${SESSION_NOTE}`,
  },

  // Service
  {
    method: "get",
    path: "/auth/ok",
    operationId: "authServiceOk",
    summary: "Check the sign-in service",
    description: "Answers { ok: true } while the sign-in service is running.",
    open: true,
  },
  {
    method: "get",
    path: "/auth/error",
    operationId: "authErrorPage",
    summary: "Sign-in error page",
    description:
      "A plain page that shows a sign-in error code, for flows that end without the web app.",
    open: true,
  },
  {
    method: "get",
    path: "/auth/reference",
    operationId: "authReference",
    summary: "Sign-in service reference",
    description:
      "An interactive HTML reference of the /api/auth routes, with their request and response bodies.",
    open: true,
  },
  {
    method: "get",
    path: "/auth/open-api/generate-schema",
    operationId: "authOpenApiSchema",
    summary: "Sign-in service OpenAPI document",
    description:
      "The OpenAPI document of the /api/auth routes, with their request and response bodies, as the reference page shows them.",
    open: true,
  },

  // Two-factor authentication
  ...(
    [
      [
        "get-totp-uri",
        "authGetTotpUri",
        "Get the authenticator URI",
        "The otpauth:// URI (and QR content) for an authenticator app. Needs the password.",
      ],
      [
        "enable",
        "authEnableTwoFactor",
        "Turn on two-factor authentication",
        "Start two-factor setup with the password: answers with the authenticator URI and 10 recovery codes. It is on once a first code is verified.",
      ],
      [
        "disable",
        "authDisableTwoFactor",
        "Turn off two-factor authentication",
        "Turn two-factor authentication off with the password. Refused while the instance requires two-factor (REQUIRE_TWO_FACTOR).",
      ],
      [
        "generate-backup-codes",
        "authGenerateBackupCodes",
        "Replace recovery codes",
        "Replace the 10 recovery codes with new ones. Needs the password.",
      ],
    ] as const
  ).map(
    ([slug, operationId, summary, description]): AuthRoute => ({
      method: "post",
      path: `/auth/two-factor/${slug}`,
      operationId,
      summary,
      description: `${description}${SESSION_NOTE}`,
      tag: "Two-factor authentication",
    }),
  ),
  ...(
    [
      [
        "verify-totp",
        "authVerifyTotp",
        "Verify an authenticator code",
        "Finish a password sign-in (or two-factor setup) with an authenticator code; can trust the device for 30 days. Wrong codes count toward the account lockout.",
      ],
      [
        "send-otp",
        "authSendTwoFactorOtp",
        "Send a two-factor code by email",
        "Not set up: the second step is an authenticator app or a backup code. Always answers 400.",
      ],
      [
        "verify-otp",
        "authVerifyTwoFactorOtp",
        "Verify an emailed two-factor code",
        "Not set up, since no second-step code is ever emailed. Always refused.",
      ],
      [
        "verify-backup-code",
        "authVerifyBackupCode",
        "Use a recovery code",
        "Finish a password sign-in with a one-time recovery code. Wrong codes count toward the account lockout.",
      ],
    ] as const
  ).map(
    ([slug, operationId, summary, description]): AuthRoute => ({
      method: "post",
      path: `/auth/two-factor/${slug}`,
      operationId,
      summary,
      description,
      tag: "Two-factor authentication",
      open: true,
    }),
  ),

  // API keys (the account's keys; the REST routes under /api-key list
  // their usage)
  ...(
    [
      [
        "post",
        "create",
        "authCreateApiKey",
        "Create an API key",
        "Create an API key for the signed-in user, optionally read-only or limited to permission areas and projects, with an expiry. The key is shown once.",
      ],
      [
        "get",
        "get",
        "authGetApiKey",
        "Get an API key",
        "One of the user's API keys by ID, without the key itself.",
      ],
      [
        "post",
        "update",
        "authUpdateApiKey",
        "Update an API key",
        "Rename, enable or disable one of the user's API keys.",
      ],
      [
        "post",
        "delete",
        "authDeleteApiKey",
        "Revoke an API key",
        "Delete one of the user's API keys; it stops working at once.",
      ],
      [
        "get",
        "list",
        "authListApiKeys",
        "List API keys",
        "The signed-in user's API keys, without the keys themselves.",
      ],
    ] as const
  ).map(
    ([method, slug, operationId, summary, description]): AuthRoute => ({
      method,
      path: `/auth/api-key/${slug}`,
      operationId,
      summary,
      description: `${description}${SESSION_NOTE}`,
      tag: "API keys",
    }),
  ),

  // Instance administration of accounts
  ...(
    [
      [
        "post",
        "set-role",
        "authAdminSetRole",
        "Set a user's instance role",
        "Make a user an instance admin or remove the role; the last instance admin can't be demoted.",
      ],
      ["get", "get-user", "authAdminGetUser", "Get a user", "One account."],
      [
        "post",
        "create-user",
        "authAdminCreateUser",
        "Create a user",
        "Create an account with a password.",
      ],
      [
        "post",
        "update-user",
        "authAdminUpdateUser",
        "Update a user",
        "Change an account's details.",
      ],
      [
        "get",
        "list-users",
        "authAdminListUsers",
        "List users",
        "Every account, with search, filters and paging.",
      ],
      [
        "post",
        "list-user-sessions",
        "authAdminListUserSessions",
        "List a user's sessions",
        "A user's active sessions.",
      ],
      [
        "post",
        "ban-user",
        "authAdminBanUser",
        "Ban a user",
        "Block an account from signing in and end its sessions and API keys.",
      ],
      [
        "post",
        "unban-user",
        "authAdminUnbanUser",
        "Unban a user",
        "Let a banned account sign in again.",
      ],
      [
        "post",
        "impersonate-user",
        "authAdminImpersonateUser",
        "Impersonate a user",
        "Start a session as another user, for support.",
      ],
      [
        "post",
        "stop-impersonating",
        "authAdminStopImpersonating",
        "Stop impersonating",
        "End an impersonation session and return to the admin's own.",
      ],
      [
        "post",
        "revoke-user-session",
        "authAdminRevokeUserSession",
        "Revoke a user's session",
        "Sign out one of a user's sessions.",
      ],
      [
        "post",
        "revoke-user-sessions",
        "authAdminRevokeUserSessions",
        "Revoke a user's sessions",
        "Sign out every session of a user.",
      ],
      [
        "post",
        "remove-user",
        "authAdminRemoveUser",
        "Delete a user",
        "Delete an account with its sessions and sign-in methods. Cannot be undone. Refused with 409 for the last instance admin, and while the account is the only owner of a workspace: the message names the workspaces to transfer or delete first.",
      ],
      [
        "post",
        "set-user-password",
        "authAdminSetUserPassword",
        "Set a user's password",
        "Set a new password for an account, within the password rules.",
      ],
      [
        "post",
        "has-permission",
        "authAdminHasPermission",
        "Check an admin permission",
        "Whether the caller (or a user) holds an instance-admin permission.",
      ],
    ] as const
  ).map(
    ([method, slug, operationId, summary, description]): AuthRoute => ({
      method,
      path: `/auth/admin/${slug}`,
      operationId,
      summary,
      description: `${description} Instance admins only, with a sign-in in the last 10 minutes or the password confirmed; recorded in the instance audit trail. API keys are refused unless ALLOW_INSTANCE_ADMIN_API_KEYS is set.`,
      tag: "Instance admin",
    }),
  ),

  // Single sign-on (SAML). The plugin's other /sso/* routes are closed
  // (identity/saml-policy.ts): instance admins manage connections through
  // the /identity routes.
  {
    method: "post",
    path: "/auth/sign-in/sso",
    operationId: "authSignInSso",
    summary: "Start a single sign-on",
    description:
      "Start a sign-in with a SAML provider that an instance admin set up, found by email domain or provider ID, and answer with the provider's URL. Refused while another sign-in provider is required.",
    tag: "Single sign-on",
    open: true,
  },
  {
    method: "post",
    path: "/auth/sso/saml2/sp/acs/{providerId}",
    operationId: "authSamlAssertionConsumer",
    summary: "SAML assertion consumer service",
    description:
      "Receives a SAML response. Only responses to a sign-in started here are accepted (no unsolicited sign-ins), with timestamps required and deprecated algorithms refused.",
    tag: "Single sign-on",
    open: true,
  },
  {
    method: "get",
    path: "/auth/sso/saml2/sp/metadata",
    operationId: "authSamlMetadata",
    summary: "SAML service provider metadata",
    description:
      "The service provider metadata XML to give a SAML identity provider.",
    tag: "Single sign-on",
    open: true,
  },

  // SCIM provisioning. Only /scim/v2/* is open; tokens are managed through
  // the /identity routes.
  ...(
    [
      [
        "get",
        "Users",
        "authScimListUsers",
        "List SCIM users",
        "The users provisioned into the token's workspace (RFC 7644).",
      ],
      [
        "post",
        "Users",
        "authScimCreateUser",
        "Provision a SCIM user",
        "Create (or link) a user and add them to the token's workspace.",
      ],
      [
        "get",
        "Users/{userId}",
        "authScimGetUser",
        "Get a SCIM user",
        "One provisioned user.",
      ],
      [
        "put",
        "Users/{userId}",
        "authScimReplaceUser",
        "Replace a SCIM user",
        "Replace a provisioned user's attributes.",
      ],
      [
        "patch",
        "Users/{userId}",
        "authScimPatchUser",
        "Update a SCIM user",
        "Change attributes of a provisioned user, such as deactivating them.",
      ],
      [
        "delete",
        "Users/{userId}",
        "authScimDeleteUser",
        "Deprovision a SCIM user",
        "Remove a provisioned user from the token's workspace.",
      ],
      [
        "get",
        "ServiceProviderConfig",
        "authScimServiceProviderConfig",
        "SCIM service provider config",
        "What this SCIM server supports.",
      ],
      [
        "get",
        "Schemas",
        "authScimListSchemas",
        "List SCIM schemas",
        "The SCIM schemas this server supports.",
      ],
      [
        "get",
        "Schemas/{schemaId}",
        "authScimGetSchema",
        "Get a SCIM schema",
        "One supported SCIM schema.",
      ],
      [
        "get",
        "ResourceTypes",
        "authScimListResourceTypes",
        "List SCIM resource types",
        "The SCIM resource types this server supports.",
      ],
      [
        "get",
        "ResourceTypes/{resourceTypeId}",
        "authScimGetResourceType",
        "Get a SCIM resource type",
        "One supported SCIM resource type.",
      ],
    ] as const
  ).map(
    ([method, slug, operationId, summary, description]): AuthRoute => ({
      method,
      path: `/auth/scim/v2/${slug}`,
      operationId,
      summary,
      description: `${description} Authenticates with the workspace's SCIM token as a bearer token, not a session or API key.`,
      tag: "SCIM provisioning",
      open: true,
    }),
  ),

  // Shared devices
  {
    method: "post",
    path: "/auth/shared-device/redeem",
    operationId: "authRedeemSharedDeviceLink",
    summary: "Set up a shared device",
    description:
      "Redeem a shared device's one-time setup code and set the device cookie in this browser.",
    tag: "Shared devices",
    open: true,
  },
  {
    method: "post",
    path: "/auth/shared-device/unlock",
    operationId: "authUnlockSharedDevice",
    summary: "Unlock a shared device",
    description:
      "Start a person's session on a shared device with their PIN. Needs the device cookie; wrong PINs are limited.",
    tag: "Shared devices",
    open: true,
  },
  {
    method: "post",
    path: "/auth/shared-device/forget",
    operationId: "authForgetSharedDevice",
    summary: "Forget a shared device",
    description: "Drop the shared device cookie from this browser.",
    tag: "Shared devices",
    open: true,
  },

  // Passkeys (utils/passkey-options.ts)
  {
    method: "get",
    path: "/auth/passkey/generate-authenticate-options",
    operationId: "authPasskeySignInOptions",
    summary: "Start passkey sign-in",
    description:
      "Get a WebAuthn challenge for signing in with a passkey. Off when local sign-in is off.",
    tag: "Passkeys",
    open: true,
  },
  {
    method: "post",
    path: "/auth/passkey/verify-authentication",
    operationId: "authPasskeySignIn",
    summary: "Sign in with a passkey",
    description:
      "Check the browser's signed passkey answer and start a session. The device must have confirmed the person (PIN, fingerprint or face).",
    tag: "Passkeys",
    open: true,
  },
  {
    method: "get",
    path: "/auth/passkey/generate-register-options",
    operationId: "authPasskeyRegisterOptions",
    summary: "Start adding a passkey",
    description: `Get a WebAuthn challenge for adding a passkey to your account. Needs a sign-in or a password confirmed (POST /user/security/confirm-password) in the last 10 minutes; otherwise 403 with code REAUTH_REQUIRED. Never an impersonated session.${SESSION_NOTE}`,
    tag: "Passkeys",
  },
  {
    method: "post",
    path: "/auth/passkey/verify-registration",
    operationId: "authPasskeyRegister",
    summary: "Add a passkey",
    description: `Save the passkey the browser created, and email the account about it. Needs the same recent sign-in.${SESSION_NOTE}`,
    tag: "Passkeys",
  },
  {
    method: "get",
    path: "/auth/passkey/list-user-passkeys",
    operationId: "authListPasskeys",
    summary: "List your passkeys",
    description: `The passkeys on your account.${SESSION_NOTE}`,
    tag: "Passkeys",
  },
  {
    method: "post",
    path: "/auth/passkey/update-passkey",
    operationId: "authRenamePasskey",
    summary: "Rename a passkey",
    description: `Change one of your passkeys' names.${SESSION_NOTE}`,
    tag: "Passkeys",
  },
  {
    method: "post",
    path: "/auth/passkey/delete-passkey",
    operationId: "authDeletePasskey",
    summary: "Remove a passkey",
    description: `Remove one of your passkeys; it can no longer sign in. Needs the same recent sign-in as adding one.${SESSION_NOTE}`,
    tag: "Passkeys",
  },
];

/** Registers AUTH_ROUTES on the OpenAPI document; no request handling. */
export function authRouteInventory(registry: OpenAPIHono["openAPIRegistry"]) {
  for (const route of AUTH_ROUTES) {
    registry.registerPath({
      method: route.method,
      path: route.path,
      tags: [route.tag ?? "Authentication"],
      operationId: route.operationId,
      summary: route.summary,
      description: route.description,
      ...(route.open ? { security: [] } : {}),
      responses: {
        200: {
          description:
            "Answered by the sign-in service; see /api/auth/reference for the body",
        },
      },
    });
  }
}
