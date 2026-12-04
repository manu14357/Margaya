import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { SharedDeviceSetupLink } from "@/fetchers/shared-device/shared-devices";
import { formatDateTime } from "@/lib/format";
import { SHARED_DEVICE_SETUP_PATH } from "@/lib/shared-device";
import { toast } from "@/lib/toast";

/** The setup link of a device as this web app opens it. */
export function setupLinkUrl(code: string) {
  // The code rides in the fragment: browsers never send it to a server or
  // put it in a Referer header.
  return `${window.location.origin}${SHARED_DEVICE_SETUP_PATH}#code=${encodeURIComponent(code)}`;
}

/**
 * Shows a device's one-time setup link. The API keeps only a hash of the
 * code, so this is the one chance to copy it.
 */
export function SharedDeviceSetupLinkDialog({
  link,
  onClose,
}: {
  link: SharedDeviceSetupLink | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const url = link ? setupLinkUrl(link.setupCode) : "";

  const close = () => {
    setCopied(false);
    onClose();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success(t("settings:sharedDevices.link.copied"));
    } catch {
      toast.error(t("settings:sharedDevices.link.copyError"));
    }
  };

  return (
    <Dialog
      open={link !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("settings:sharedDevices.link.title")}</DialogTitle>
          <DialogDescription>{link?.device.name}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="shared-device-setup-url"
              className="font-medium text-foreground text-xs"
            >
              {t("settings:sharedDevices.link.label")}
            </label>
            <div className="flex gap-2">
              <Input
                id="shared-device-setup-url"
                readOnly
                value={url}
                className="font-mono text-xs"
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button variant="outline" onClick={() => void copy()}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied
                  ? t("settings:sharedDevices.link.copiedButton")
                  : t("settings:sharedDevices.link.copy")}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              {link
                ? t("settings:sharedDevices.link.expires", {
                    time: formatDateTime(link.setupExpiresAt),
                  })
                : null}
            </p>
          </div>
          <ol className="list-decimal space-y-1 ps-5 text-muted-foreground text-sm">
            <li>{t("settings:sharedDevices.link.step1")}</li>
            <li>{t("settings:sharedDevices.link.step2")}</li>
            <li>{t("settings:sharedDevices.link.step3")}</li>
          </ol>
          <Alert>
            <AlertDescription>
              {t("settings:sharedDevices.link.warning")}
            </AlertDescription>
          </Alert>
        </DialogPanel>
        <DialogFooter>
          <Button onClick={close}>
            {t("settings:sharedDevices.link.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
