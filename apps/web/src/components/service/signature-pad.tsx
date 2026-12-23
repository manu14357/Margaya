import { Eraser, Type } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

// The drawing goes on the job report, which prints on white paper: the ink is
// black whatever the theme, and the pad itself is white.
const INK = "black";
const HEIGHT = 160;

export type SignaturePadHandle = {
  /** The drawing as a PNG data URL, or null while nothing is drawn. */
  toDataUrl: () => string | null;
};

/**
 * A pad to sign on with a finger, pen or mouse. "Use the typed name" writes
 * the name instead, for keyboards and screen readers.
 */
export function SignaturePad({
  name,
  onChange,
  padRef,
  disabled,
  className,
}: {
  /** The typed name, for "Use the typed name". */
  name: string;
  onChange: (drawn: boolean) => void;
  padRef: React.RefObject<SignaturePadHandle | null>;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [drawn, setDrawn] = useState(false);

  const context = useCallback(
    () => canvas.current?.getContext("2d") ?? null,
    [],
  );

  const mark = useCallback(
    (value: boolean) => {
      setDrawn(value);
      onChange(value);
    },
    [onChange],
  );

  // Size the bitmap to the element so lines stay sharp and the ink lands
  // under the finger, also after the tablet is turned. Resizing clears the
  // bitmap, so what is drawn is kept and put back, smaller when it must fit.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const sizeBitmap = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(element.clientWidth * scale);
      const height = Math.round(HEIGHT * scale);
      if (width === 0 || (element.width === width && element.height === height))
        return;
      const before = document.createElement("canvas");
      before.width = element.width;
      before.height = element.height;
      before.getContext("2d")?.drawImage(element, 0, 0);
      element.width = width;
      element.height = height;
      const ctx = element.getContext("2d");
      if (!ctx) return;
      const shrink = Math.min(1, width / before.width, height / before.height);
      ctx.drawImage(
        before,
        0,
        0,
        before.width * shrink,
        before.height * shrink,
      );
      ctx.scale(scale, scale);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = INK;
      ctx.fillStyle = INK;
    };
    sizeBitmap();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sizeBitmap);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    padRef.current = {
      toDataUrl: () =>
        drawn && canvas.current ? canvas.current.toDataURL("image/png") : null,
    };
  }, [drawn, padRef]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const down = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    last.current = point(event);
    const ctx = context();
    if (ctx && last.current) {
      ctx.beginPath();
      ctx.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!drawn) mark(true);
  };

  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const ctx = context();
    const next = point(event);
    if (ctx) {
      ctx.beginPath();
      ctx.moveTo(last.current.x, last.current.y);
      ctx.lineTo(next.x, next.y);
      ctx.stroke();
    }
    last.current = next;
  };

  const up = () => {
    drawing.current = false;
    last.current = null;
  };

  const clear = () => {
    const element = canvas.current;
    const ctx = context();
    if (element && ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, element.width, element.height);
      ctx.restore();
    }
    mark(false);
  };

  const typeName = () => {
    const element = canvas.current;
    const ctx = context();
    const text = name.trim();
    if (!element || !ctx || !text) return;
    clear();
    const width = element.clientWidth;
    let size = 40;
    ctx.font = `italic ${size}px serif`;
    while (size > 14 && ctx.measureText(text).width > width - 32) {
      size -= 2;
      ctx.font = `italic ${size}px serif`;
    }
    ctx.textBaseline = "middle";
    ctx.fillText(text, 16, HEIGHT / 2);
    mark(true);
  };

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={
          drawn
            ? t("service:signature.pad.signed")
            : t("service:signature.pad.empty")
        }
        className={cn(
          "block w-full touch-none rounded-md border border-border bg-white",
          disabled && "opacity-60",
        )}
        style={{ height: HEIGHT }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={up}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          {t("service:signature.pad.hint")}
        </p>
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled || !name.trim()}
            onClick={typeName}
          >
            <Type aria-hidden />
            {t("service:signature.pad.useName")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled || !drawn}
            onClick={clear}
          >
            <Eraser aria-hidden />
            {t("service:signature.pad.clear")}
          </Button>
        </div>
      </div>
    </div>
  );
}
