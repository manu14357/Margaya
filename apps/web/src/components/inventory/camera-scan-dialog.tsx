import { CameraOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { createCodeReader } from "@/lib/scan/camera";

const READ_EVERY_MS = 180;

/** The phone's camera, reading codes until one is found or it is closed. */
export function CameraScanDialog({
  open,
  onOpenChange,
  onCode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCode: (code: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("inventory:scan.camera.title")}</DialogTitle>
          <DialogDescription>
            {t("inventory:scan.camera.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {/* Mounted only while open, so the camera is never left on. */}
          {open && (
            <CameraView
              onCode={(code) => {
                onOpenChange(false);
                onCode(code);
              }}
            />
          )}
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            size="xl"
            className="w-full sm:w-auto"
            onClick={() => onOpenChange(false)}
          >
            {t("inventory:scan.camera.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Failure = "refused" | "unavailable";

function CameraView({ onCode }: { onCode: (code: string) => void }) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;

    const run = async () => {
      const read = await createCodeReader();
      if (!read) {
        setFailure("unavailable");
        return;
      }
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      const video = videoRef.current;
      if (stopped || !video) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      video.srcObject = stream;
      await video.play();
      const look = async () => {
        if (stopped) return;
        // A frame that can't be read yet is not an error: look again.
        const code = await read(video).catch(() => null);
        if (stopped) return;
        if (code) {
          stopped = true;
          navigator.vibrate?.(60);
          onCodeRef.current(code);
          return;
        }
        timer = window.setTimeout(() => void look(), READ_EVERY_MS);
      };
      void look();
    };

    run().catch((error: unknown) => {
      if (stopped) return;
      setFailure(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "refused"
          : "unavailable",
      );
    });
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
  }, []);

  if (failure) {
    return (
      <div
        role="alert"
        className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-10 text-center text-sm"
      >
        <CameraOff aria-hidden className="size-6 text-muted-foreground" />
        <p>
          {failure === "refused"
            ? t("inventory:scan.camera.refused")
            : t("inventory:scan.camera.unavailable")}
        </p>
      </div>
    );
  }
  return (
    <div className="relative overflow-hidden rounded-lg bg-black">
      <video
        ref={videoRef}
        muted
        playsInline
        aria-label={t("inventory:scan.camera.title")}
        className="aspect-[3/4] max-h-[55dvh] w-full object-cover sm:aspect-video"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-[12%] inset-y-[28%] rounded-xl border-2 border-white/85"
      />
    </div>
  );
}
