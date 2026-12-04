import { useTranslation } from "react-i18next";
import { SettingsRow } from "@/components/settings-layout";
import { Switch } from "@/components/ui/switch";
import { useDeviceDensityStore } from "@/store/device-density";
import { useUserPreferencesStore } from "@/store/user-preferences";

/**
 * The floor layout's two switches: the account's (synced, follows the
 * person) and this device's (kept in this browser, for shared devices).
 * While the device switch is on it wins, so the account switch says so.
 */
export default function FloorLayoutSettings() {
  const { t } = useTranslation();
  const density = useUserPreferencesStore((state) => state.density);
  const setDensity = useUserPreferencesStore((state) => state.setDensity);
  const deviceFloor = useDeviceDensityStore((state) => state.floor);
  const setDeviceFloor = useDeviceDensityStore((state) => state.setFloor);

  return (
    <>
      <SettingsRow
        label={t("settings:preferencesPage.floorLayout")}
        description={t(
          deviceFloor
            ? "settings:preferencesPage.floorLayoutDeviceOn"
            : "settings:preferencesPage.floorLayoutDescription",
        )}
        htmlFor="preference-floor-layout"
      >
        <Switch
          id="preference-floor-layout"
          checked={density === "floor"}
          onCheckedChange={(checked) =>
            setDensity(checked ? "floor" : "standard")
          }
        />
      </SettingsRow>
      <SettingsRow
        label={t("settings:preferencesPage.floorLayoutDevice")}
        description={t("settings:preferencesPage.floorLayoutDeviceDescription")}
        htmlFor="preference-floor-layout-device"
      >
        <Switch
          id="preference-floor-layout-device"
          checked={deviceFloor}
          onCheckedChange={setDeviceFloor}
        />
      </SettingsRow>
    </>
  );
}
