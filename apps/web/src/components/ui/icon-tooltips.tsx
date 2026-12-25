import { useEffect, useRef, useState } from "react";
import { Tooltip, TooltipContent } from "@/components/ui/tooltip";

const OPEN_DELAY = 500;
/** Moving from one icon to the next shows its tooltip at once. */
const WARM_FOR = 400;
/** Bigger than any icon button: a card or row that carries a label. */
const MAX_SIZE = 64;

/**
 * The icon-only button or link at `target` that explains itself only to
 * screen readers: a label, no visible text and no tooltip of its own.
 */
export function iconControl(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const control = target.closest<HTMLElement>("button, a[href]");
  if (!control?.getAttribute("aria-label")?.trim()) return null;
  // Its own tooltip, or the browser's, already says it. An open menu does too.
  if (control.closest("[data-has-tooltip], [title]")) return null;
  if (control.querySelector("[data-has-tooltip], [title]")) return null;
  if (control.getAttribute("aria-expanded") === "true") return null;
  if (
    ["switch", "checkbox", "radio"].includes(control.getAttribute("role") ?? "")
  )
    return null;
  const { width, height } = control.getBoundingClientRect();
  if (width > MAX_SIZE || height > MAX_SIZE) return null;
  const copy = control.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll(".sr-only, svg")) hidden.remove();
  return copy.textContent?.trim() ? null : control;
}

/**
 * One tooltip for every icon-only button and link without a tooltip of its
 * own: it shows the button's `aria-label` on hover and on keyboard focus, so
 * naming an icon button is all a screen has to do. Mounted once at the root.
 */
export function IconTooltips() {
  const [shown, setShown] = useState<{
    anchor: HTMLElement;
    label: string;
  } | null>(null);
  const current = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closedAt = 0;
    let visible = false;

    const hide = () => {
      clearTimeout(timer);
      current.current = null;
      if (!visible) return;
      visible = false;
      closedAt = performance.now();
      setShown(null);
    };
    const show = (control: HTMLElement) => {
      const label = control.getAttribute("aria-label")?.trim();
      // Gone or changed while waiting (a menu opened, a row went away).
      if (!label || !control.isConnected || iconControl(control) !== control) {
        return;
      }
      visible = true;
      setShown({ anchor: control, label });
    };
    const enter = (control: HTMLElement | null) => {
      if (control === current.current) return;
      const warm = visible || performance.now() - closedAt < WARM_FOR;
      hide();
      if (!control) return;
      current.current = control;
      timer = setTimeout(() => show(control), warm ? 0 : OPEN_DELAY);
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.buttons) return;
      enter(iconControl(event.target));
    };
    const onFocusIn = (event: FocusEvent) => {
      const control = iconControl(event.target);
      enter(control?.matches(":focus-visible") ? control : null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") hide();
    };

    document.addEventListener("pointerover", onPointerOver);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("scroll", hide, { capture: true, passive: true });
    document.documentElement.addEventListener("pointerleave", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", onPointerOver);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", hide, { capture: true });
      document.documentElement.removeEventListener("pointerleave", hide);
    };
  }, []);

  if (!shown) return null;
  return (
    <Tooltip open>
      <TooltipContent anchor={shown.anchor} className="pointer-events-none">
        {shown.label}
      </TooltipContent>
    </Tooltip>
  );
}
