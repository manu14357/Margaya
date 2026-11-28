// The board components read the editor handle and the board document while
// rendering; keep compiler memoisation away like the editor itself does.
"use no memo";

import {
  createElement,
  observeBoard,
  orderBetween,
  PAGE_NOTE_SIZE,
  readElements,
  topOrder,
  writeElements,
} from "@margaya/whiteboard";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { PenTool, StickyNote, Unlock } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import PageSyncBadge from "@/components/page/collab/page-sync-badge";
import type { PageCollaboration } from "@/components/page/collab/use-page-collaboration";
import { usePageMembers } from "@/components/page/use-page-members";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  CollaboratorIdentity,
  PageNoteTarget,
  WhiteboardEditorHandle,
} from "@/components/whiteboard/editor/types";
import { WhiteboardEditor } from "@/components/whiteboard/editor/whiteboard-editor";
import { useBoardTheme } from "@/components/whiteboard/use-board-theme";
import { useWhiteboardCollaboration } from "@/components/whiteboard/use-whiteboard-collaboration";
import type { PageCanvasInfo } from "@/fetchers/page/page-canvas";
import { getWhiteboardLinkPreview } from "@/fetchers/whiteboard/whiteboard-link-preview";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import {
  pageCanvasKey,
  useEnsurePageCanvas,
} from "@/hooks/queries/page/use-page-canvas";
import { useWhiteboard } from "@/hooks/queries/whiteboard/use-whiteboard";
import { authClient } from "@/lib/auth-client";
import { boardColorFor } from "@/lib/whiteboards/board-presence";
import { uploadWhiteboardFile } from "@/lib/whiteboards/upload-whiteboard-file";
import { uploadWhiteboardImage } from "@/lib/whiteboards/upload-whiteboard-image";
import {
  whiteboardAssetUrl,
  whiteboardPath,
} from "@/lib/whiteboards/whiteboard-paths";
import type { Page } from "@/types/page";
import { PageNoteEditor } from "./page-note-editor";
import { useLivePageNote } from "./use-live-page-note";

type PageCanvasProps = {
  page: Page;
  workspaceId: string;
  projectId: string;
  canvas: PageCanvasInfo | undefined;
  canvasError: boolean;
  onRetry: () => void;
  /** The page's own live document (its socket stays open in both modes). */
  collab: PageCollaboration;
  userId: string | undefined;
  /** The page's live editability, as page mode has it. */
  editable: boolean;
  storedCopyEditable: boolean;
  resolveName: (userId: string) => string;
  /** Leaves for page mode, at a top-level block when one is known. */
  onOpenInPage: (block: number | null) => void;
  /** The caller may lock and unlock the page (shown on a locked page). */
  canUnlock?: boolean;
  onUnlock?: () => void;
};

function CanvasSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex h-full items-center justify-center bg-muted/30"
    >
      <Skeleton className="h-2/3 w-2/3 max-w-3xl rounded-xl" />
    </div>
  );
}

function CanvasMessage({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <PenTool />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? (
          <EmptyDescription>{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}

/**
 * Canvas mode of a page: its linked board, created the first time someone
 * who may switches. Until then readers see why there is none.
 */
export default function PageCanvas(props: PageCanvasProps) {
  const { t } = useTranslation();
  const { page, canvas, canvasError, onRetry } = props;
  const ensure = useEnsurePageCanvas(page.id);
  const asked = useRef(false);
  const shouldCreate = Boolean(
    canvas?.available && !canvas.whiteboardId && canvas.canCreate,
  );

  // Created on the first switch: no extra click for the first person.
  useEffect(() => {
    if (!shouldCreate || asked.current) return;
    asked.current = true;
    ensure.mutate();
  }, [ensure, shouldCreate]);

  if (canvasError) {
    return (
      <CanvasMessage
        title={t("pages:canvas.loadError")}
        action={
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("pages:canvas.retry")}
          </Button>
        }
      />
    );
  }
  if (!canvas) return <CanvasSkeleton />;
  if (!canvas.available) {
    return (
      <CanvasMessage
        title={t("pages:canvas.unavailableTitle")}
        description={t("pages:canvas.unavailableDescription")}
      />
    );
  }
  const whiteboardId = canvas.whiteboardId;
  if (!whiteboardId) {
    if (ensure.isError) {
      return (
        <CanvasMessage
          title={t("pages:canvas.createError")}
          action={
            <Button variant="outline" size="sm" onClick={() => ensure.mutate()}>
              {t("pages:canvas.retry")}
            </Button>
          }
        />
      );
    }
    if (canvas.canCreate && (ensure.isPending || !asked.current)) {
      return <CanvasSkeleton />;
    }
    // Asked once already (the canvas was deleted since): ask before again.
    if (canvas.canCreate) {
      return (
        <CanvasMessage
          title={t("pages:canvas.noCanvasTitle")}
          action={
            <Button variant="outline" size="sm" onClick={() => ensure.mutate()}>
              {t("pages:canvas.create")}
            </Button>
          }
        />
      );
    }
    // A locked page can't get a canvas, even for its owner: say why, and
    // offer the unlock to whoever may.
    if (page.isLocked) {
      return (
        <CanvasMessage
          title={t("pages:canvas.noCanvasTitle")}
          description={t(
            props.canUnlock && props.onUnlock
              ? "pages:canvas.lockedCanUnlock"
              : "pages:canvas.lockedDescription",
          )}
          action={
            props.canUnlock && props.onUnlock ? (
              <Button variant="outline" size="sm" onClick={props.onUnlock}>
                <Unlock />
                {t("pages:canvas.unlock")}
              </Button>
            ) : undefined
          }
        />
      );
    }
    return (
      <CanvasMessage
        title={t("pages:canvas.noCanvasTitle")}
        description={t("pages:canvas.noCanvasDescription")}
      />
    );
  }
  return (
    <PageCanvasBoard
      key={whiteboardId}
      {...props}
      whiteboardId={whiteboardId}
    />
  );
}

/** Whether the board holds a live page note of `pageId`. */
function useHasPageNote(
  doc: import("yjs").Doc | null,
  pageId: string,
): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!doc) return;
    const check = () =>
      setHas(
        readElements(doc).some(
          (element) =>
            element.type === "page" &&
            element.pageId === pageId &&
            element.display === "note",
        ),
      );
    check();
    return observeBoard(doc, check);
  }, [doc, pageId]);
  return has;
}

function PageCanvasBoard({
  page,
  workspaceId,
  projectId,
  collab: pageCollab,
  userId,
  editable,
  storedCopyEditable,
  resolveName,
  onOpenInPage,
  whiteboardId,
}: PageCanvasProps & { whiteboardId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const sessionUser = session?.user;
  const { getMember } = usePageMembers(workspaceId);
  const theme = useBoardTheme();
  const boardQuery = useWhiteboard(whiteboardId);
  const board = boardQuery.data;
  const ai = useAiAvailability(board?.projectId ?? projectId);
  const [handle, setHandle] = useState<WhiteboardEditorHandle | null>(null);
  const [openNote, setOpenNote] = useState<PageNoteTarget | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const noteEditorRef = useRef<Editor | null>(null);

  const user = useMemo<CollaboratorIdentity | null>(
    () =>
      sessionUser
        ? {
            id: sessionUser.id,
            name: sessionUser.name || sessionUser.email || "",
            color: boardColorFor(sessionUser.id),
            image: sessionUser.image ?? null,
          }
        : null,
    [sessionUser],
  );
  const memberOf = useCallback(
    (id: string) => {
      const member = getMember(id);
      return member ? { name: member.name, image: member.image } : null;
    },
    [getMember],
  );
  const collab = useWhiteboardCollaboration({
    whiteboardId: board ? whiteboardId : "",
    user,
    getMember: memberOf,
  });

  // A canvas deleted elsewhere: ask again, which offers a new one.
  const terminalKind = collab.terminal?.kind;
  const gone =
    terminalKind === "gone" ||
    terminalKind === "notVisible" ||
    (boardQuery.isError && !board);
  useEffect(() => {
    if (!gone) return;
    void queryClient.invalidateQueries({ queryKey: pageCanvasKey(page.id) });
  }, [gone, page.id, queryClient]);

  // The page's live content draws its note at once, for every keystroke.
  const liveDoc =
    pageCollab.doc && (pageCollab.hasSynced || pageCollab.hasLocalCopy)
      ? pageCollab.doc
      : null;
  const live = useLivePageNote(liveDoc, true);
  const pageNotes = useMemo(
    () =>
      live
        ? new Map([
            [
              page.id,
              {
                blocks: live.blocks,
                blockSources: live.sources,
                truncated: live.truncated,
              },
            ],
          ])
        : undefined,
    [live, page.id],
  );

  const hasNote = useHasPageNote(collab.doc, page.id);
  const readOnly =
    !board?.capabilities.canEdit ||
    !collab.canWrite ||
    Boolean(collab.terminal) ||
    collab.fallback ||
    collab.tooLarge;

  const addNote = () => {
    const doc = collab.doc;
    if (!doc || readOnly) return;
    const elements = readElements(doc);
    const note = createElement(
      "page",
      {
        pageId: page.id,
        display: "note",
        x: 0,
        y: 0,
        ...PAGE_NOTE_SIZE,
        order: orderBetween(topOrder(elements), null),
      },
      { userId: userId ?? null },
    );
    writeElements(doc, [note]);
    window.requestAnimationFrame(() => handle?.scrollToElement(note.id));
  };

  const uploadImage = useCallback(
    (file: File) => uploadWhiteboardImage(whiteboardId, file),
    [whiteboardId],
  );
  const uploadFile = useCallback(
    (file: File) => uploadWhiteboardFile(whiteboardId, file),
    [whiteboardId],
  );
  const linkPreview = useCallback(
    (url: string) => getWhiteboardLinkPreview(whiteboardId, url),
    [whiteboardId],
  );
  const imageUrl = useCallback(
    (assetId: string) => whiteboardAssetUrl(whiteboardId, assetId),
    [whiteboardId],
  );
  const onOpenPageNote = useCallback(
    (note: PageNoteTarget) => {
      // Only this page's note edits in place; another page's opens it.
      if (note.pageId !== page.id) {
        onOpenInPage(null);
        return;
      }
      setOpenNote(note);
    },
    [onOpenInPage, page.id],
  );

  const cantConnect =
    collab.fallback ||
    terminalKind === "roomFull" ||
    terminalKind === "protocol" ||
    collab.failedAttempts >= 5;

  const renderBoard = () => {
    if (!board || !collab.doc) return <CanvasSkeleton />;
    if (collab.fallback && collab.storedCopy.isError) {
      return (
        <CanvasMessage
          title={t("whiteboards:screen.storedCopyError")}
          action={
            <Button variant="outline" size="sm" onClick={collab.retry}>
              {t("pages:canvas.retry")}
            </Button>
          }
        />
      );
    }
    return (
      <WhiteboardEditor
        key={collab.doc.guid}
        doc={collab.doc}
        awareness={collab.awareness}
        readOnly={readOnly}
        user={user}
        workspaceId={workspaceId}
        projectId={board.projectId}
        whiteboardId={board.id}
        theme={theme}
        uploadImage={readOnly ? undefined : uploadImage}
        uploadFile={readOnly ? undefined : uploadFile}
        linkPreview={readOnly ? undefined : linkPreview}
        imageUrl={imageUrl}
        onReady={setHandle}
        synced={collab.fallback || collab.hasSynced}
        aiEnabled={ai.available}
        pageNotes={pageNotes}
        onOpenPageNote={onOpenPageNote}
      />
    );
  };

  return (
    <div
      ref={containerRef}
      className="relative h-full min-h-0 overflow-hidden bg-background"
      data-slot="page-canvas-board"
    >
      {renderBoard()}
      {board && (
        // Top centre: the editor's own chrome holds the corners. On a phone
        // or tablet the board's zoom bar spans the top, so this goes below it.
        <div className="pointer-events-none absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center max-sm:top-16 pointer-coarse:top-16">
          <div className="pointer-events-auto flex items-center gap-1 rounded-lg border border-border/80 bg-background/95 p-1 shadow-sm">
            <PageSyncBadge
              status={collab.status}
              hasSynced={collab.hasSynced}
              saveError={collab.saveError}
              cantConnect={cantConnect}
              lastSavedAt={collab.lastSavedAt}
              onRetry={collab.retry}
            />
            {!hasNote && !readOnly && collab.doc && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("pages:canvas.addNote")}
                title={t("pages:canvas.addNote")}
                onClick={addNote}
              >
                <StickyNote aria-hidden="true" />
                <span className="hidden sm:inline">
                  {t("pages:canvas.addNote")}
                </span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("pages:canvas.openBoard")}
              title={t("pages:canvas.openBoard")}
              render={
                <Link
                  to={whiteboardPath(workspaceId, board.projectId, board.id)}
                />
              }
            >
              <PenTool aria-hidden="true" />
              <span className="hidden sm:inline">
                {t("pages:canvas.openBoard")}
              </span>
            </Button>
          </div>
        </div>
      )}
      {openNote && (
        <PageNoteEditor
          note={openNote}
          container={containerRef.current}
          page={page}
          workspaceId={workspaceId}
          userId={userId}
          collab={pageCollab}
          editable={editable}
          storedCopyEditable={storedCopyEditable}
          resolveName={resolveName}
          editorRef={noteEditorRef}
          onClose={() => setOpenNote(null)}
          onOpenInPage={(block) => {
            setOpenNote(null);
            onOpenInPage(block);
          }}
        />
      )}
    </div>
  );
}
