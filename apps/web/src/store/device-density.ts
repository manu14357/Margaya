import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// The floor layout's device switch. It lives only in this browser (never in
// the server-synced preferences), so a shared tablet keeps the floor layout
// for everyone who signs in on it, and signing out does not clear it.
// public/theme-init.js reads the persisted copy before the first paint.

export const DEVICE_DENSITY_STORAGE_KEY = "device-density";

type DeviceDensityStore = {
  floor: boolean;
  setFloor: (floor: boolean) => void;
};

export const useDeviceDensityStore = create<DeviceDensityStore>()(
  persist(
    (set) => ({
      floor: false,
      setFloor: (floor) => set({ floor }),
    }),
    {
      name: DEVICE_DENSITY_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      onRehydrateStorage: () => (state) => {
        if (state && typeof state.floor !== "boolean") state.setFloor(false);
      },
    },
  ),
);
