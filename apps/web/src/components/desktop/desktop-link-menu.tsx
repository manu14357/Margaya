import { AppWindow, ExternalLink, Link2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/menu";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import {
  externalHref,
  getDesktopBridge,
  keepsBrowserContextMenu,
  openInSystemBrowser,
} from "@/lib/desktop";
import { openInNewWindow } from "@/lib/desktop-new-window";
import { toast } from "@/lib/toast";

type LinkTarget = { url: string; external: boolean; x: number; y: number };

/**
 * The link a right-click means: the one under the pointer, or in a table row
 * the row's own record (its first link), as anywhere in the row opens it.
 */
export function linkForContextMenu(
  event: globalThis.MouseEvent,
): HTMLAnchorElement | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const own = target.closest("a[href]");
  if (own instanceof HTMLAnchorElement) return own;
  // A button, field or selected text in the row has its own meaning.
  if (keepsBrowserContextMenu(event)) return null;
  if (target.closest("button, input, select, textarea, [role='button']")) {
    return null;
  }
  const row = target.closest("tbody tr, [role='row'], [data-record-row]");
  return row?.querySelector<HTMLAnchorElement>("a[href]") ?? null;
}

/**
 * The desktop app's own menu on links. The app hides the browser's (it opens
 * windows the app does not control), which left a right-click on a record
 * dead; this one opens it in another app window or copies its address.
 * Screens with a menu of their own (tasks, projects) keep it. Nothing in a
 * browser.
 */
export function DesktopLinkMenu() {
  const [active] = useState(() => getDesktopBridge() !== null);
  return active ? <LinkMenu /> : null;
}

function LinkMenu() {
  const { t } = useTranslation();
  const [link, setLink] = useState<LinkTarget | null>(null);
  // Kept while the menu fades out, so its items don't change under it.
  const last = useRef<LinkTarget | null>(null);
  if (link) last.current = link;
  const shown = link ?? last.current;

  useEffect(() => {
    // Bubble phase on the document: a screen's own menu has claimed the
    // press (preventDefault) before it gets here.
    const onContextMenu = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented) return;
      const anchor = linkForContextMenu(event);
      const href = anchor?.getAttribute("href");
      if (!anchor || !href || href.startsWith("#")) return;
      if (!/^https?:$/.test(anchor.protocol)) return;
      event.preventDefault();
      setLink({
        url: anchor.href,
        external: externalHref(anchor.href) !== null,
        x: event.clientX,
        y: event.clientY,
      });
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, []);

  const copy = async () => {
    if (!shown) return;
    if (await copyToClipboard(shown.url)) {
      toast.success(t("common:filePreview.linkCopied"));
    } else {
      toast.error(t("common:filePreview.copyFailed"));
    }
  };
  const open = () => {
    if (!shown) return;
    if (shown.external) {
      openInSystemBrowser(shown.url);
      return;
    }
    const { pathname, search, hash } = new URL(shown.url);
    openInNewWindow(`${pathname}${search}${hash}`);
  };

  return (
    <DropdownMenu
      open={link !== null}
      onOpenChange={(next) => {
        if (!next) setLink(null);
      }}
    >
      <DropdownMenuContent
        align="start"
        sideOffset={2}
        className="min-w-52"
        anchor={
          shown
            ? { getBoundingClientRect: () => new DOMRect(shown.x, shown.y) }
            : undefined
        }
      >
        <DropdownMenuItem onClick={open}>
          {shown?.external ? (
            <ExternalLink aria-hidden />
          ) : (
            <AppWindow aria-hidden />
          )}
          {shown?.external
            ? t("common:filePreview.openInBrowser")
            : t("common:actions.openInNewWindow")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={copy}>
          <Link2 aria-hidden />
          {t("common:filePreview.copyLink")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
