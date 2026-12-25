import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { authClient } from "@/lib/auth-client";
import { HttpError } from "@/lib/http-error";

// Shared devices. Admin and PIN routes use the typed client; enrolling a
// browser and unlocking go through Better Auth (they set cookies), so they
// use the auth client.

const api = client["shared-device"];

export type SharedDeviceList = InferResponseType<
  (typeof api)["workspace"][":workspaceId"]["$get"],
  200
>;
export type SharedDevice = SharedDeviceList["devices"][number];
export type SharedDeviceSettings = SharedDeviceList["settings"];
export type SharedDeviceSetupLink = InferResponseType<
  (typeof api)[":id"]["setup-link"]["$post"],
  200
>;
export type SharedDevicePinStatus = InferResponseType<
  (typeof api)["pin"]["$get"],
  200
>;
export type SharedDeviceLockScreen = InferResponseType<
  (typeof api)["device"]["$get"],
  200
>;
export type SharedDeviceSession = InferResponseType<
  (typeof api)["session"]["$get"],
  200
>;
export type EnrollDeviceInput = InferRequestType<
  (typeof api)["workspace"][":workspaceId"]["devices"]["$post"]
>["json"];
export type UpdateDeviceInput = InferRequestType<
  (typeof api)[":id"]["$patch"]
>["json"];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

/** The message of an API error body, if it has one. */
export function sharedDeviceErrorMessage(error: unknown): string | null {
  if (!(error instanceof Error) || !error.message) return null;
  try {
    const body = JSON.parse(error.message) as { message?: unknown };
    return typeof body.message === "string" ? body.message : null;
  } catch {
    return error.message;
  }
}

export async function listSharedDevices(workspaceId: string) {
  const response = await api.workspace[":workspaceId"].$get({
    param: { workspaceId },
  });
  await ok(response);
  return (await response.json()) as SharedDeviceList;
}

export async function updateSharedDeviceSettings(input: {
  workspaceId: string;
  settings: SharedDeviceSettings;
}) {
  const response = await api.workspace[":workspaceId"].settings.$put({
    param: { workspaceId: input.workspaceId },
    json: input.settings,
  });
  await ok(response);
  return (await response.json()) as SharedDeviceSettings;
}

export async function enrollSharedDevice(input: {
  workspaceId: string;
  device: EnrollDeviceInput;
}) {
  const response = await api.workspace[":workspaceId"].devices.$post({
    param: { workspaceId: input.workspaceId },
    json: input.device,
  });
  await ok(response);
  return (await response.json()) as SharedDeviceSetupLink;
}

export async function updateSharedDevice(input: {
  id: string;
  changes: UpdateDeviceInput;
}) {
  const response = await api[":id"].$patch({
    param: { id: input.id },
    json: input.changes,
  });
  await ok(response);
  return (await response.json()) as SharedDevice;
}

export async function createSharedDeviceSetupLink(id: string) {
  const response = await api[":id"]["setup-link"].$post({ param: { id } });
  await ok(response);
  return (await response.json()) as SharedDeviceSetupLink;
}

export async function revokeSharedDevice(id: string) {
  const response = await api[":id"].$delete({ param: { id } });
  await ok(response);
  return response.json();
}

export async function getSharedDevicePin() {
  const response = await api.pin.$get();
  await ok(response);
  return (await response.json()) as SharedDevicePinStatus;
}

export async function setSharedDevicePin(pin: string) {
  const response = await api.pin.$put({ json: { pin } });
  await ok(response);
  return (await response.json()) as SharedDevicePinStatus;
}

export async function removeSharedDevicePin() {
  const response = await api.pin.$delete();
  await ok(response);
  return (await response.json()) as SharedDevicePinStatus;
}

export async function setSharedDeviceBadge(badgeCode: string) {
  const response = await api.pin.badge.$put({ json: { badgeCode } });
  await ok(response);
  return (await response.json()) as SharedDevicePinStatus;
}

export async function removeSharedDeviceBadge() {
  const response = await api.pin.badge.$delete();
  await ok(response);
  return (await response.json()) as SharedDevicePinStatus;
}

/** The lock screen of the enrolled device this browser is; 401 when not. */
export async function getSharedDeviceLockScreen() {
  const response = await api.device.$get();
  await ok(response);
  return (await response.json()) as SharedDeviceLockScreen;
}

/** Who a scanned badge belongs to; it unlocks nothing by itself. */
export async function findSharedDeviceBadge(badgeCode: string) {
  const response = await api.device.badge.$post({ json: { badgeCode } });
  await ok(response);
  return (await response.json()).person;
}

/** The shared device the current session is on; counts as use. */
export async function getSharedDeviceSession() {
  const response = await api.session.$get();
  await ok(response);
  return (await response.json()) as SharedDeviceSession;
}

export type UnlockResult = {
  user: { id: string; name: string };
  workspaceId: string;
  projectId: string | null;
  floor: boolean;
};

export class SharedDeviceAuthError extends Error {
  status: number;
  code: string | undefined;
  retryAfterSeconds: number | undefined;

  constructor(input: {
    status: number;
    code?: string;
    message?: string;
    retryAfterSeconds?: number;
  }) {
    super(input.message ?? "");
    this.name = "SharedDeviceAuthError";
    this.status = input.status;
    this.code = input.code;
    this.retryAfterSeconds = input.retryAfterSeconds;
  }
}

type AuthFetchError = {
  status: number;
  code?: string;
  message?: string;
  retryAfterSeconds?: number;
};

async function authPost<T>(path: string, body: Record<string, unknown>) {
  let retryAfter: number | undefined;
  const { data, error } = await authClient.$fetch<T>(path, {
    method: "POST",
    body,
    // Not a workspace change: Better Auth's stores need no refetch signal.
    disableSignal: true,
    onError: ({ response }) => {
      const header = Number(response.headers.get("Retry-After"));
      retryAfter = Number.isFinite(header) && header > 0 ? header : undefined;
    },
  });
  if (error) {
    const failure = error as AuthFetchError;
    throw new SharedDeviceAuthError({
      status: failure.status,
      code: failure.code,
      message: failure.message,
      retryAfterSeconds: retryAfter,
    });
  }
  return data as T;
}

/** Turns this browser into the device a setup link was made for. */
export function redeemSharedDeviceLink(code: string) {
  return authPost<{ device: { id: string; name: string } }>(
    "/shared-device/redeem",
    { code },
  );
}

/** Opens a session for one person on this device, with their PIN. */
export function unlockSharedDevice(
  input: ({ userId: string } | { badgeCode: string }) & { pin: string },
) {
  return authPost<UnlockResult>("/shared-device/unlock", input);
}

/** Removes the device credential from this browser. */
export function forgetSharedDevice() {
  return authPost<{ success: boolean }>("/shared-device/forget", {});
}
