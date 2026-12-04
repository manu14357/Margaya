import { currentSharedDevice } from "./session";

// History made on a shared device stays the person's: the row's userId is
// whoever unlocked it. The device only adds a hint, "via shared device X",
// read from the request store like an agent's "on behalf of".

export type SharedDeviceVia = { id: string; name: string };

/** eventData with the shared-device hint added when there is one. */
export function withSharedDeviceVia(
  eventData: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  const device = currentSharedDevice();
  if (!device) return eventData ?? null;
  return {
    ...(eventData ?? {}),
    sharedDevice: { id: device.id, name: device.name },
  };
}
