import { type Density, resolveDensity } from "@/lib/density";
import { useDeviceDensityStore } from "@/store/device-density";
import { useUserPreferencesStore } from "@/store/user-preferences";

/** The layout density in effect: this device's switch, else the account's. */
export function useDensity(): Density {
  const account = useUserPreferencesStore((state) => state.density);
  const deviceFloor = useDeviceDensityStore((state) => state.floor);
  return resolveDensity(account, deviceFloor);
}
