import { useEffect, useRef, useState } from "react";

/** What to go back to: the focused control, or the button of its open menu. */
function opener(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  const menu = active.closest("[role=menu]");
  const trigger = menu?.getAttribute("aria-labelledby");
  return (trigger && document.getElementById(trigger)) || active;
}

/**
 * Many dialogs exist only while they are open (`{editing && <EditDialog />}`)
 * and are gone before the dialog itself can hand the focus back, which left
 * keyboard and screen reader users at the top of the page. Rendered in every
 * dialog, alert and sheet: when it goes and nothing else took the focus, the
 * control that opened it gets it again.
 */
export function ReturnFocus() {
  const [target] = useState(opener);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestAnimationFrame(() => {
        const active = document.activeElement;
        // Strict mode runs this once while still open.
        if (mounted.current || (active && active !== document.body)) return;
        if (target?.isConnected) target.focus({ preventScroll: true });
      });
    };
  }, [target]);

  return null;
}
