import { MapPin, MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import CommentThreadPanel from "@/components/comment-thread/comment-thread-panel";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetPanel } from "@/components/ui/sheet";
import { SheetHeaderBar } from "@/components/ui/sheet-header-bar";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useCommentThreads } from "@/hooks/queries/comment-thread/use-comment-threads";
import { useCommentUi } from "@/lib/comment-threads/comment-ui-store";
import { openThreadCount } from "@/lib/comment-threads/filter-threads";
import type { CommentThread } from "@/types/comment-thread";

type WhiteboardCommentsProps = {
  whiteboardId: string;
  isArchived: boolean;
  /** Whether a board element still exists (pins on deleted ones detach). */
  hasElement?: (elementId: string) => boolean;
};

/**
 * The board's comments: a header button with the open-thread count, and a
 * sheet with the threads. "Drop a pin" closes the sheet and waits for a
 * click on the canvas (comment-pins.tsx), which opens it again with the new
 * thread's composer; a click on a pin opens it on that thread.
 */
export default function WhiteboardComments({
  whiteboardId,
  isArchived,
  hasElement,
}: WhiteboardCommentsProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const target = { type: "whiteboard" as const, id: whiteboardId };
  const query = useCommentThreads(target);
  const setPlacing = useCommentUi((state) => state.setPlacing);
  const placing = useCommentUi((state) => state.placingOn === whiteboardId);
  const clearDraft = useCommentUi((state) => state.clearDraft);
  const request = useCommentUi((state) =>
    state.panelRequest?.targetId === whiteboardId
      ? state.panelRequest.at
      : null,
  );
  useEffect(() => {
    if (request !== null) setOpen(true);
  }, [request]);
  // Leaving the board ends pin mode.
  useEffect(() => () => setPlacing(null), [setPlacing]);

  const count = openThreadCount(query.data?.threads);
  const label = t("common:commentThreads.boardButton");
  const canComment = query.data?.canComment ?? false;

  const anchorLabel = (thread: CommentThread) => {
    if (thread.anchorKind === "point")
      return t("common:commentThreads.anchors.point");
    if (thread.anchorKind === "element") {
      const id = thread.anchor?.elementId;
      return id && hasElement && !hasElement(id)
        ? t("common:commentThreads.anchors.detached")
        : t("common:commentThreads.anchors.element");
    }
    return null;
  };

  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={
                  count > 0
                    ? t("common:commentThreads.boardButtonCount", { count })
                    : label
                }
                aria-pressed={open || placing}
                className="relative text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
                onClick={() => {
                  if (placing) setPlacing(null);
                  setOpen((value) => !value);
                }}
              />
            }
          >
            <MessageSquare className="size-4" />
            {count > 0 && (
              <span
                aria-hidden="true"
                className="absolute -end-0.5 -top-0.5 min-w-4 rounded-full bg-primary px-1 text-[10px] text-primary-foreground tabular-nums leading-4"
              >
                {count > 99 ? "99+" : count}
              </span>
            )}
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) clearDraft();
        }}
      >
        <SheetContent side="right">
          <SheetHeaderBar
            title={t("common:commentThreads.title")}
            description={t("common:commentThreads.boardDescription")}
          />
          <SheetPanel>
            <CommentThreadPanel
              target={target}
              anchorLabel={anchorLabel}
              wholePlaceholder={t("common:commentThreads.boardPlaceholder")}
              closedNote={
                isArchived ? (
                  <p className="text-muted-foreground text-xs">
                    {t("common:commentThreads.boardArchivedNote")}
                  </p>
                ) : null
              }
              actions={
                canComment ? (
                  <Button
                    variant="outline"
                    size="xs"
                    className="ms-auto gap-1"
                    onClick={() => {
                      clearDraft();
                      setOpen(false);
                      setPlacing(whiteboardId);
                    }}
                  >
                    <MapPin className="size-3.5" />
                    {t("common:commentThreads.dropPin")}
                  </Button>
                ) : null
              }
            />
          </SheetPanel>
        </SheetContent>
      </Sheet>
    </>
  );
}
