import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Layout from "@/components/common/layout";
import PageTitle from "@/components/page-title";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { isSharedDeviceMode } from "@/lib/shared-device";
import { useAskPanel } from "./ask-store";

/**
 * The full-page AI chat (/dashboard/workspace/$workspaceId/ai). It gives
 * the one mounted Ask panel a place to render at full width, with history
 * on the left, so the conversation carries over from the docked window.
 */
export function AskFullPage() {
  const { t } = useTranslation();
  const setSlot = useAskPanel((state) => state.setSlot);
  const setOpen = useAskPanel((state) => state.setOpen);
  const { available, isPending, data } = useAiAvailability();
  // Pending also covers the moment before the workspace is known, when
  // nothing is loading yet. A shared device never asks: AI is off there.
  const unavailable = !available && (!isPending || isSharedDeviceMode());
  const [element, setElement] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!element) return;
    // The docked window closes: the chat now lives on this page.
    setOpen(false);
    setSlot(element);
    return () => setSlot(null);
  }, [element, setSlot, setOpen]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <PageTitle title={t("ai:ask.title")} />
      {available ? (
        <h1 className="sr-only">{t("ai:ask.title")}</h1>
      ) : (
        // Without the chat's own header the page still needs a top row: the
        // desktop app's title bar (drag area, room for the window buttons).
        <Layout.TopBar title={t("ai:ask.title")} />
      )}
      {unavailable && (
        <p className="m-auto max-w-sm px-6 text-center text-muted-foreground text-sm">
          {t(
            // On here, but not for this person's role.
            data?.workspaceEnabled && data.instanceEnabled && !data.canUse
              ? "ai:off.noAccess"
              : "ai:ask.fullPageUnavailable",
          )}
        </p>
      )}
      {/* Without AI the slot stays empty: it must not take the room the
          message needs to sit in the middle. */}
      <div
        ref={setElement}
        className={unavailable ? "hidden" : "flex min-h-0 flex-1"}
      />
    </div>
  );
}
