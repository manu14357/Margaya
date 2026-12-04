import { createFileRoute } from "@tanstack/react-router";
import { SharedDeviceLockScreen } from "@/components/shared-device/lock-screen";

export const Route = createFileRoute("/shared-device/")({
  component: SharedDeviceLockScreen,
});
