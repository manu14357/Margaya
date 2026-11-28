import { ArrowLeft, Frame, PenTool, Search } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useWhiteboardContent } from "@/hooks/queries/whiteboard/use-whiteboard-content";
import { useWhiteboards } from "@/hooks/queries/whiteboard/use-whiteboards";
import { cn } from "@/lib/cn";

export type WhiteboardEmbedChoice = {
  whiteboardId: string;
  /** "" for the whole board. */
  frameId: string;
  /** The board's title, or the frame's name for a frame. */
  title: string;
};

type FrameOption = { id: string; name: string; order: string };

/** The live frames of a board's elements, in stacking order. */
export function framesOf(elements: readonly unknown[]): FrameOption[] {
  const frames: FrameOption[] = [];
  for (const raw of elements) {
    if (!raw || typeof raw !== "object") continue;
    const element = raw as Record<string, unknown>;
    if (element.type !== "frame" || element.deleted === true) continue;
    if (typeof element.id !== "string") continue;
    frames.push({
      id: element.id,
      name: typeof element.name === "string" ? element.name.trim() : "",
      order: typeof element.order === "string" ? element.order : "",
    });
  }
  return frames.sort((a, b) =>
    a.order < b.order ? -1 : a.order > b.order ? 1 : 0,
  );
}

const ROW =
  "flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none transition-colors duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 motion-reduce:transition-none";

function Loading() {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-3/4" />
    </div>
  );
}

function FrameStep({
  board,
  onPick,
}: {
  board: { id: string; title: string };
  onPick: (choice: WhiteboardEmbedChoice) => void;
}) {
  const { t } = useTranslation();
  const content = useWhiteboardContent(board.id, true);
  const frames = useMemo(
    () => framesOf(content.data?.elements ?? []),
    [content.data],
  );
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className={ROW}
        onClick={() =>
          onPick({ whiteboardId: board.id, frameId: "", title: board.title })
        }
        data-testid="whiteboard-embed-whole-board"
      >
        <PenTool
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1 truncate">
          {t("pages:editor.whiteboardEmbed.wholeBoard")}
        </span>
      </button>
      <p className="px-2 pt-1 font-medium text-muted-foreground text-xs">
        {t("pages:editor.whiteboardEmbed.frames")}
      </p>
      {content.isLoading ? (
        <Loading />
      ) : content.isError ? (
        <p className="px-2 text-muted-foreground text-sm">
          {t("pages:editor.whiteboardEmbed.framesFailed")}
        </p>
      ) : frames.length === 0 ? (
        <p className="px-2 text-muted-foreground text-sm">
          {t("pages:editor.whiteboardEmbed.noFrames")}
        </p>
      ) : (
        <ul
          className="flex max-h-64 flex-col gap-0.5 overflow-y-auto"
          aria-label={t("pages:editor.whiteboardEmbed.frames")}
        >
          {frames.map((frame) => {
            const name =
              frame.name || t("pages:editor.whiteboardEmbed.untitledFrame");
            return (
              <li key={frame.id}>
                <button
                  type="button"
                  className={ROW}
                  onClick={() =>
                    onPick({
                      whiteboardId: board.id,
                      frameId: frame.id,
                      title: frame.name,
                    })
                  }
                >
                  <Frame
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

type WhiteboardEmbedPickerProps = {
  open: boolean;
  projectId: string;
  onPick: (choice: WhiteboardEmbedChoice) => void;
  onClose: () => void;
};

/**
 * Picks a live board of the page's project, then the whole board or one of
 * its frames.
 */
export default function WhiteboardEmbedPicker({
  open,
  projectId,
  onPick,
  onClose,
}: WhiteboardEmbedPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const [board, setBoard] = useState<{ id: string; title: string } | null>(
    null,
  );
  const boards = useWhiteboards(
    projectId,
    { archived: false, q: deferred },
    { enabled: open },
  );

  useEffect(() => {
    if (open) {
      setQuery("");
      setBoard(null);
    }
  }, [open]);

  const untitled = t("whiteboards:list.untitled");
  const list = boards.data?.whiteboards ?? [];

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {board
              ? board.title || untitled
              : t("pages:editor.whiteboardEmbed.pickerTitle")}
          </DialogTitle>
          <DialogDescription>
            {board
              ? t("pages:editor.whiteboardEmbed.pickFrame")
              : t("pages:editor.whiteboardEmbed.pickerDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-3">
          {board ? (
            <FrameStep board={board} onPick={onPick} />
          ) : (
            <>
              <InputGroup>
                <InputGroupAddon>
                  <Search aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t(
                    "pages:editor.whiteboardEmbed.searchPlaceholder",
                  )}
                  aria-label={t(
                    "pages:editor.whiteboardEmbed.searchPlaceholder",
                  )}
                />
              </InputGroup>
              {boards.isLoading ? (
                <Loading />
              ) : boards.isError ? (
                <p className="py-6 text-center text-muted-foreground text-sm">
                  {t("pages:editor.whiteboardEmbed.loadFailed")}
                </p>
              ) : list.length === 0 ? (
                <p className="py-6 text-center text-muted-foreground text-sm">
                  {t("pages:editor.whiteboardEmbed.noResults")}
                </p>
              ) : (
                <ul
                  className="flex max-h-80 flex-col gap-0.5 overflow-y-auto"
                  aria-label={t("pages:editor.whiteboardEmbed.results")}
                >
                  {list.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={cn(ROW)}
                        onClick={() =>
                          setBoard({ id: item.id, title: item.title })
                        }
                      >
                        {item.icon ? (
                          <span
                            aria-hidden="true"
                            className="inline-flex size-4 shrink-0 items-center justify-center leading-none"
                          >
                            {item.icon}
                          </span>
                        ) : (
                          <PenTool
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate">
                          {item.title || untitled}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          {board && (
            <Button variant="ghost" onClick={() => setBoard(null)}>
              <ArrowLeft aria-hidden="true" />
              {t("pages:editor.whiteboardEmbed.back")}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
