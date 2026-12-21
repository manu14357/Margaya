// The browser half of passkeys. The server sends WebAuthn options as JSON
// with binary fields in base64url, and expects the browser's answer in the
// same shape; these helpers convert both ways without a library.

type Base64Url = string;

type DescriptorJSON = {
  id: Base64Url;
  type?: string;
  transports?: string[];
};

export type RegistrationOptionsJSON = {
  challenge: Base64Url;
  rp: { name: string; id?: string };
  user: { id: Base64Url; name: string; displayName: string };
  pubKeyCredParams: { type: string; alg: number }[];
  timeout?: number;
  excludeCredentials?: DescriptorJSON[];
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
  extensions?: AuthenticationExtensionsClientInputs;
};

export type AuthenticationOptionsJSON = {
  challenge: Base64Url;
  rpId?: string;
  timeout?: number;
  allowCredentials?: DescriptorJSON[];
  userVerification?: UserVerificationRequirement;
  extensions?: AuthenticationExtensionsClientInputs;
};

export function base64UrlToBuffer(value: Base64Url): ArrayBuffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function bufferToBase64Url(buffer: ArrayBuffer | ArrayBufferView) {
  const bytes =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Whether this browser can use passkeys at all. */
export function passkeysSupported(
  win: Window & typeof globalThis = window,
): boolean {
  return (
    typeof win.PublicKeyCredential === "function" &&
    typeof win.navigator?.credentials?.create === "function" &&
    win.isSecureContext !== false
  );
}

function descriptors(list: DescriptorJSON[] | undefined) {
  return list?.map((item) => ({
    id: base64UrlToBuffer(item.id),
    type: "public-key" as const,
    transports: item.transports as AuthenticatorTransport[] | undefined,
  }));
}

function attachment(credential: PublicKeyCredential) {
  return credential.authenticatorAttachment ?? undefined;
}

/** Creates a passkey; the answer the server's verify-registration expects. */
export async function createPasskey(options: RegistrationOptionsJSON) {
  const credential = (await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: base64UrlToBuffer(options.challenge),
      user: { ...options.user, id: base64UrlToBuffer(options.user.id) },
      pubKeyCredParams:
        options.pubKeyCredParams as PublicKeyCredentialParameters[],
      excludeCredentials: descriptors(options.excludeCredentials),
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new DOMException("No passkey", "NotAllowedError");
  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: attachment(credential),
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      attestationObject: bufferToBase64Url(response.attestationObject),
      transports: response.getTransports?.() ?? [],
    },
  };
}

/** Asks for a passkey; the answer the server's verify-authentication expects. */
export async function askForPasskey(options: AuthenticationOptionsJSON) {
  const credential = (await navigator.credentials.get({
    publicKey: {
      ...options,
      challenge: base64UrlToBuffer(options.challenge),
      allowCredentials: descriptors(options.allowCredentials),
      // The server refuses a passkey the device didn't unlock with a PIN,
      // fingerprint or face, so ask the device for it up front.
      userVerification: "required",
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new DOMException("No passkey", "NotAllowedError");
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: attachment(credential),
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      signature: bufferToBase64Url(response.signature),
      userHandle: response.userHandle
        ? bufferToBase64Url(response.userHandle)
        : undefined,
    },
  };
}

/** The person closed the browser's prompt or it timed out: not an error. */
export function isPasskeyCancel(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "NotAllowedError" || error.name === "AbortError")
  );
}
